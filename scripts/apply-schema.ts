/**
 * Apply db/schema.sql to Neon and seed the three demo accounts (plus the test runner's).
 * Safe to run more than once. Run with: npm run db:schema
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "@neondatabase/serverless";

const DEMO_ACCOUNTS_SQL = `
  INSERT INTO accounts (email, name, initials, role) VALUES
    ('frontdesk@carebase.demo', 'Jordan Lee',     'JL', 'front_desk'),
    ('clinician@carebase.demo', 'Dr. Priya Shah', 'PS', 'clinician'),
    ('admin@carebase.demo',     'Alex Morgan',    'AM', 'admin')
  ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, initials = EXCLUDED.initials
`;

/** Step 9: the test runner's accounts. Hidden from Sign in; their questions skip the public cap. */
const TEST_ACCOUNTS_SQL = `
  INSERT INTO accounts (email, name, initials, role, is_test) VALUES
    ('tests-frontdesk@carebase.demo', 'Test Runner (Front Desk)', 'TF', 'front_desk', true),
    ('tests-clinician@carebase.demo', 'Test Runner (Clinician)',  'TC', 'clinician',  true),
    ('tests-admin@carebase.demo',     'Test Runner (Admin)',      'TA', 'admin',      true)
  ON CONFLICT (email) DO UPDATE SET is_test = true, role = EXCLUDED.role
`;

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set. Add it to .env.local.");

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    // Pool uses the simple query protocol, so the whole file runs in one call.
    await pool.query(readFileSync(join(process.cwd(), "db", "schema.sql"), "utf8"));
    const seeded = await pool.query(DEMO_ACCOUNTS_SQL);
    await pool.query(TEST_ACCOUNTS_SQL);

    const { rows } = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
    );
    console.log(`Schema applied. ${rows.length} tables:`);
    for (const row of rows) console.log(`  ${row.table_name}`);
    console.log(`Demo accounts inserted or renamed: ${seeded.rowCount} (roles are left as they are).`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
