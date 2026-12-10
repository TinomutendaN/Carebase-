"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ROLE_LABELS, ROLES, type Role } from "@/lib/access";
import { cx } from "@/lib/cx";
import { CheckCircleIcon, SwitchRoleIcon } from "@/components/ui/icons";

/**
 * The up-down button on the sidebar's account card. Opens a small menu above it:
 * pick a role to switch straight away (POST /api/session), or sign out (DELETE).
 */
export function SwitchRoleMenu({ role }: { role: Role }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Role | "signout" | null>(null);
  const [error, setError] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function switchTo(next: Role) {
    if (next === role) {
      setOpen(false);
      return;
    }
    setBusy(next);
    setError(false);
    const response = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: next }),
    }).catch(() => null);
    if (!response?.ok) {
      setBusy(null);
      setError(true);
      return;
    }
    setOpen(false);
    setBusy(null);
    router.push("/dashboard");
    router.refresh();
  }

  async function signOut() {
    setBusy("signout");
    setError(false);
    const response = await fetch("/api/session", { method: "DELETE" }).catch(() => null);
    if (!response?.ok) {
      setBusy(null);
      setError(true);
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-label="Switch role"
        title="Switch role"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          "flex size-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-label hover:bg-divider hover:text-ink",
          open && "bg-divider text-ink",
        )}
      >
        <SwitchRoleIcon />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Switch role"
          className="absolute right-0 bottom-[calc(100%+10px)] z-50 box-border flex w-60 flex-col gap-1 rounded-[14px] border border-hairline bg-surface p-2 shadow-[0_14px_34px_rgba(40,52,120,0.14)]"
        >
          <span className="px-2.5 pt-1 pb-1.5 text-[11px] font-semibold tracking-[0.12em] text-label">SWITCH ROLE</span>
          {ROLES.map((r) => {
            const current = r === role;
            return (
              <button
                key={r}
                type="button"
                role="menuitemradio"
                aria-checked={current}
                disabled={busy !== null}
                onClick={() => switchTo(r)}
                className={cx(
                  "flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border-none px-2.5 py-2 text-left font-sans text-[13px] font-semibold disabled:cursor-default",
                  current ? "bg-[#F4F6FF] text-[#3056D3]" : "bg-transparent text-ink hover:bg-divider",
                )}
              >
                <span>{busy === r ? `Switching to ${ROLE_LABELS[r]}…` : ROLE_LABELS[r]}</span>
                {current && <CheckCircleIcon size={18} strokeWidth={2.2} className="flex-none" />}
              </button>
            );
          })}
          <div className="my-1 h-px bg-divider" />
          <button
            type="button"
            role="menuitem"
            disabled={busy !== null}
            onClick={signOut}
            className="w-full cursor-pointer rounded-[10px] border-none bg-transparent px-2.5 py-2 text-left font-sans text-[13px] font-semibold text-secondary hover:bg-divider hover:text-ink disabled:cursor-default"
          >
            {busy === "signout" ? "Signing out…" : "Sign out"}
          </button>
          {error && (
            <p role="alert" className="m-0 px-2.5 pb-1 text-xs text-red">
              That didn&apos;t work. Try again.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
