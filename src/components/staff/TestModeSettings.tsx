"use client";

import { useState } from "react";
import { FlaskConical, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, btn, useApi } from "@/components/staff/accounting/ui";
import { TurnOffDialog } from "@/components/staff/TestModeBar";

/** Settings → Test Mode: practise with a copy of the shop that vanishes when it is turned off. */
export function TestModeSettings() {
  const { data } = useApi<{ on: boolean; here: boolean }>("/api/test-mode");
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState(false);
  const here = data?.here ?? false;
  const elsewhere = !!data?.on && !here;

  async function start() {
    setBusy(true);
    try {
      await api("/api/test-mode", "POST", { action: "start" });
      window.location.href = "/admin";
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not turn Test Mode on");
      setBusy(false);
    }
  }

  return (
    <div className={`rounded-2xl border p-5 lg:col-span-2 ${here ? "border-gold bg-gold/10" : "border-border bg-card"}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 gap-3">
          <span className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${here ? "bg-gold text-forest-deep" : "bg-muted text-muted-foreground"}`}>
            <FlaskConical className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="font-medium text-foreground">Test Mode{data ? (here ? ": ON" : ": OFF") : "…"}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {here
                ? "Turn it off to delete everything made in it and go back to your real records."
                : "Practise with a copy of your menu and settings. Payments are pretend, no messages are sent, and everything made in it is deleted when you turn it off."}
            </p>
            {!here && <p className="mt-1 text-sm text-muted-foreground">Only this browser changes. It won&apos;t show or ring for real orders while Test Mode is on, so keep another device signed in.</p>}
          </div>
        </div>
        <button
          role="switch"
          aria-checked={here}
          aria-label="Test Mode"
          disabled={!data || busy}
          onClick={() => (here ? setEnding(true) : void start())}
          className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${here ? "bg-forest" : "bg-muted-foreground/40"}`}
        >
          <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full bg-white shadow transition-transform ${here ? "translate-x-7" : "translate-x-1"}`}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-forest" />}</span>
        </button>
      </div>
      {elsewhere && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-sm">
          <span className="text-muted-foreground">Test records from another browser are still kept. Switch on to open them.</span>
          <button onClick={() => setEnding(true)} className={btn.plain}>
            Delete Test Records
          </button>
        </div>
      )}
      {ending && <TurnOffDialog onClose={() => setEnding(false)} />}
    </div>
  );
}
