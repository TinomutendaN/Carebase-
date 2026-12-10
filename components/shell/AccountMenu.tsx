"use client";

import { useEffect, useRef, useState } from "react";
import { cx } from "@/lib/cx";
import { SwitchRoleIcon } from "@/components/ui/icons";

/**
 * The up-down button on the sidebar's account card. Opens a small menu above
 * the card with Sign out (DELETE /api/session), which returns to Sign in.
 */
export function AccountMenu() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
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

  async function signOut() {
    setBusy(true);
    setError(false);
    const response = await fetch("/api/session", { method: "DELETE" }).catch(() => null);
    if (!response?.ok) {
      setBusy(false);
      setError(true);
      return;
    }
    // A full page load, not router.push + refresh: those race (the refresh re-renders the
    // signed-in page, whose layout redirects too) and the menu can hang on "Signing out…".
    // It also drops any signed-in pages held in the client router cache.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- deliberate full load, see above
    window.location.assign("/");
  }

  return (
    // Not `relative`: the menu is positioned against the whole account card (see Sidebar), so it never runs off-screen.
    <div ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Account menu"
        title="Account menu"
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
          aria-label="Account menu"
          className="absolute right-0 bottom-[calc(100%+8px)] left-0 z-50 box-border flex flex-col gap-1 rounded-[14px] border border-hairline bg-surface p-2 shadow-[0_14px_34px_rgba(40,52,120,0.14)]"
        >
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={signOut}
            className="w-full cursor-pointer rounded-[10px] border-none bg-transparent px-2.5 py-2 text-left font-sans text-[13px] font-semibold text-ink hover:bg-divider disabled:cursor-default"
          >
            {busy ? "Signing out…" : "Sign out"}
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
