"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { FlaskConical, Loader2 } from "lucide-react";
import { useAuth } from "@/lib/auth-client";
import { Modal } from "@/components/staff/Modal";
import { api, btn } from "@/components/staff/accounting/ui";

/** Deletes everything made in Test Mode, then opens the real records. */
export async function turnOffTestMode() {
  await api("/api/test-mode", "DELETE");
  try {
    window.localStorage.removeItem("ela_cart_v1");
  } catch {}
  window.location.href = "/admin/settings";
}

export function TurnOffDialog({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Turn Off Test Mode?" onClose={onClose} busy={busy} size="sm">
      <p className="text-sm text-foreground/80">Everything made or changed in Test Mode is deleted for good, including any menu or settings changes. Your real records are not touched.</p>
      <div className="mt-6 flex justify-end gap-2">
        <button onClick={onClose} disabled={busy} className={btn.plain}>
          Cancel
        </button>
        <button
          disabled={busy}
          className={btn.danger}
          onClick={async () => {
            setBusy(true);
            try {
              await turnOffTestMode();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Could not turn Test Mode off");
              setBusy(false);
            }
          }}
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Turn Off And Delete
        </button>
      </div>
    </Modal>
  );
}

/** Shown on every page of a browser in Test Mode, so it can't be mistaken for the real thing. */
export function TestModeBar() {
  const { test, user, refresh } = useAuth();
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState(false);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-test-mode", test);
    if (!test) return;
    // Another device may have turned it off.
    const check = () => document.visibilityState === "visible" && void refresh();
    const timer = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [test, refresh]);

  if (!test) return null;
  const customer = user?.role === "customer";

  async function go() {
    setBusy(true);
    try {
      await api("/api/test-mode", "POST", { action: customer ? "admin" : "customer" });
      window.location.href = customer ? "/admin" : "/";
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong");
      setBusy(false);
    }
  }

  return (
    <>
      <div role="status" className="test-bar flex items-center gap-2 bg-gold px-3 text-forest-deep sm:gap-3 sm:px-5">
        <FlaskConical className="h-4 w-4 shrink-0" />
        <span className="whitespace-nowrap text-sm font-semibold">Test Mode</span>
        <span className="hidden min-w-0 truncate text-sm md:block print:block">Nothing here is real. No money is taken and no messages are sent.</span>
        <span className="ml-auto flex shrink-0 gap-1.5 print:hidden">
          <button onClick={go} disabled={busy} className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-forest-deep/30 px-3 text-xs font-medium hover:bg-forest-deep/10 disabled:opacity-60">
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {customer ? "Back To Admin" : "Order As Customer"}
          </button>
          <button onClick={() => setEnding(true)} className="h-8 whitespace-nowrap rounded-lg bg-forest-deep px-3 text-xs font-medium text-white hover:opacity-90">
            Turn Off
          </button>
        </span>
      </div>
      {ending && <TurnOffDialog onClose={() => setEnding(false)} />}
    </>
  );
}
