/**
 * Reset demo: put the shared database back to the state a demo starts from.
 *
 *  - Default roles: frontdesk@ = Front Desk, clinician@ = Clinician, admin@ = Admin
 *    (and the test runner's accounts likewise), since Admin can swap them.
 *  - Intake: the three demo documents (intake_04, referral_01, referral_03) back to
 *    "waiting for review"; every other uploaded document removed, and patients
 *    added by approving intake documents removed (with their records).
 *  - Lab results added by hand ("Simulate lab result", scripts/demo-lab.ts): removed.
 *    Imported Synthea results (synthea_id set) are kept.
 *  - Tasks: all removed, then rebuilt: sample staff tasks (db/seed.sql) and
 *    automatic lab follow-ups (lib/follow-ups.ts), due dates from today's clinic date.
 *  - Audit log: cleared last, except each account's latest "Viewed record" row per
 *    patient, so everyone's "Recently viewed" history stays (user's rule).
 *
 * Kept: Synthea patients and their records, wearables, the evidence library, test runs.
 *
 * Dry run by default (shows what would change). Run for real with:
 *   npm run db:reset -- --yes
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool, type PoolClient } from "@neondatabase/serverless";
import { clinicTimeZone, clinicToday } from "../lib/clinic-date";
import { createFollowUps, FOLLOW_UP_WINDOW_DAYS } from "../lib/follow-ups";

const DEMO_DOCUMENTS = ["intake_04", "referral_01", "referral_03"];
const DEFAULT_ROLES: [email: string, role: string][] = [
  ["frontdesk@carebase.demo", "front_desk"],
  ["clinician@carebase.demo", "clinician"],
  ["admin@carebase.demo", "admin"],
  ["tests-frontdesk@carebase.demo", "front_desk"],
  ["tests-clinician@carebase.demo", "clinician"],
  ["tests-admin@carebase.demo", "admin"],
];

/** file_name matches one of the demo documents, e.g. "intake_04.jpg". */
const IS_DEMO_DOC = `split_part(file_name, '.', 1) = ANY($1::text[])`;

/**
 * The audit rows "Recently viewed" is built from (lib/db/queries/audit.ts getRecentlyViewed):
 * each account's latest "Viewed record" row per Synthea patient, not via the Dashboard.
 * Kept on reset so every account's history survives.
 */
const KEPT_VIEWS = `
  SELECT DISTINCT ON (account_email, record_id) id
  FROM audit_log
  WHERE kind = 'view' AND action = 'Viewed record' AND record_type = 'patient'
    AND (details->>'via') IS DISTINCT FROM 'dashboard'
    AND record_id IN (SELECT id::text FROM patients WHERE source = 'synthea')
  ORDER BY account_email, record_id, occurred_at DESC`;

async function count(client: PoolClient, query: string, params: unknown[] = []): Promise<number> {
  const { rows } = await client.query(query, params);
  return Number(rows[0].n);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set. Add it to .env.local.");
  const apply = process.argv.includes("--yes");

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    const roles = await client.query(
      `SELECT email, role FROM accounts WHERE email = ANY($1::text[]) ORDER BY id`,
      [DEFAULT_ROLES.map(([email]) => email)],
    );
    const wrongRoles = roles.rows.filter((r) => DEFAULT_ROLES.find(([e]) => e === r.email)?.[1] !== r.role);
    const demoDocs = await client.query(`SELECT file_name, status FROM intake_documents WHERE ${IS_DEMO_DOC} ORDER BY file_name`, [DEMO_DOCUMENTS]);
    const plan = {
      "Accounts with a changed role": wrongRoles.map((r) => `${r.email} (now ${r.role})`).join(", ") || "none",
      "Demo documents found": demoDocs.rows.map((d) => `${d.file_name} (${d.status})`).join(", ") || "NONE",
      "Other intake documents to remove": await count(client, `SELECT count(*) n FROM intake_documents WHERE NOT (${IS_DEMO_DOC})`, [DEMO_DOCUMENTS]),
      "Patients added through Intake to remove": await count(client, `SELECT count(*) n FROM patients WHERE source = 'intake'`),
      "Hand-added lab results to remove": await count(client, `SELECT count(*) n FROM lab_results WHERE synthea_id IS NULL`),
      "Tasks to rebuild (now)": await count(client, `SELECT count(*) n FROM tasks`),
      "Audit log rows to clear": await count(client, `SELECT count(*) n FROM audit_log WHERE id NOT IN (${KEPT_VIEWS})`),
      'Audit log rows kept for "Recently viewed"': await count(client, `SELECT count(*) n FROM (${KEPT_VIEWS}) k`),
    };
    console.log(`Clinic today: ${clinicToday()} (${clinicTimeZone()})`);
    for (const [label, value] of Object.entries(plan)) console.log(`  ${label}: ${value}`);

    if (demoDocs.rows.length !== DEMO_DOCUMENTS.length) {
      throw new Error(`Expected ${DEMO_DOCUMENTS.length} demo documents (${DEMO_DOCUMENTS.join(", ")}); found ${demoDocs.rows.length}. Nothing changed.`);
    }
    if (!apply) {
      console.log("\nDry run: nothing changed. Run with --yes to reset.");
      return;
    }

    // Step 1, in one transaction: everything except the follow-up rule.
    await client.query("BEGIN");
    for (const [email, role] of DEFAULT_ROLES) {
      await client.query(`UPDATE accounts SET role = $2 WHERE email = $1`, [email, role]);
    }
    await client.query(`DELETE FROM tasks`);
    await client.query(`DELETE FROM intake_documents WHERE NOT (${IS_DEMO_DOC})`, [DEMO_DOCUMENTS]);
    await client.query(`DELETE FROM patients WHERE source = 'intake'`); // cascades to their records
    await client.query(
      `UPDATE intake_documents
       SET status = 'pending', patient_id = NULL, reviewed_by_id = NULL, reviewed_at = NULL
       WHERE ${IS_DEMO_DOC}`,
      [DEMO_DOCUMENTS],
    );
    await client.query(`DELETE FROM lab_results WHERE synthea_id IS NULL`);
    await client.query("SELECT set_config('carebase.today', $1, true), set_config('carebase.tz', $2, true)", [
      clinicToday(),
      clinicTimeZone(),
    ]);
    const staff = await client.query(readFileSync(join(process.cwd(), "db", "seed.sql"), "utf8"));
    await client.query("COMMIT");
    console.log(`\nRoles restored, intake reset, staff tasks added: ${staff.rowCount ?? 0}.`);

    // Step 2: the automatic follow-ups (they use their own connection). The imported
    // results stop at the Synthea run date, so a plain 7-day window from today can find
    // none. Stretch it to reach back from the newest out-of-range lab day instead, which
    // rebuilds the same tasks the demo had when that data was fresh.
    const { rows: latest } = await client.query(
      `SELECT ($1::date - max((taken_at AT TIME ZONE $2)::date))::int AS gap
       FROM lab_results
       WHERE (value < normal_low OR value > normal_high) AND (taken_at AT TIME ZONE $2)::date <= $1::date`,
      [clinicToday(), clinicTimeZone()],
    );
    const windowDays = Math.max(0, latest[0]?.gap ?? 0) + FOLLOW_UP_WINDOW_DAYS;
    const { created, updated, reopened } = await createFollowUps({ windowDays });
    console.log(
      `Lab follow-up tasks (window ${windowDays} days): ${created.length} created, ${updated.length} updated, ${reopened.length} reopened.`,
    );

    // Step 3: a clean audit log, except the rows "Recently viewed" is read from.
    const cleared = await client.query(`DELETE FROM audit_log WHERE id NOT IN (${KEPT_VIEWS})`);
    const kept = await count(client, `SELECT count(*) n FROM audit_log`);
    console.log(`Audit log cleared: ${cleared.rowCount ?? 0} rows removed, ${kept} kept for "Recently viewed".`);
    console.log("Demo reset.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
