"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { api, btn, Field, Input, Notice, PageHead, todayKey, useApi } from "./ui";

type Settings = { gst: { registered: boolean; rate: number; from: string | null }; gstin: string | null; legalName: string | null; claimInputTax: boolean; lockDate: string | null };

export function AccountingSettings() {
  const { data, error } = useApi<{ settings: Settings }>("settings");
  const [v, setV] = useState<{ gstRegistered: boolean; gstin: string; legalName: string; gstRate: string; gstFrom: string; claimInputTax: boolean; lockDate: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const s = data?.settings;
    if (s) setV({ gstRegistered: s.gst.registered, gstin: s.gstin ?? "", legalName: s.legalName ?? "", gstRate: String(s.gst.rate), gstFrom: s.gst.from ?? "", claimInputTax: s.claimInputTax, lockDate: s.lockDate ?? "" });
  }, [data]);
  if (error) return <Notice tone="bad">{error}</Notice>;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!v) return;
    setBusy(true);
    setProblem(null);
    try {
      await api("settings", "PUT", { ...v, gstRate: Number(v.gstRate), gstFrom: v.gstFrom || null, lockDate: v.lockDate || null });
      toast.success("Accounting settings saved");
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="max-w-3xl">
      <PageHead title="Accounting Settings" />
      {!v ? (
        <div className="mt-6 h-72 animate-pulse rounded-xl border border-border bg-card" />
      ) : (
        <form onSubmit={save} className="mt-6 space-y-4">
          <section className="rounded-xl border border-border bg-card p-5">
            <h2 className="font-serif text-xl">GST</h2>
            <label className="mt-3 flex items-center gap-2.5 text-sm font-medium"><input type="checkbox" checked={v.gstRegistered} onChange={(e) => setV({ ...v, gstRegistered: e.target.checked })} className="h-4 w-4 accent-forest" /> The Business Is Registered For GST</label>
            {v.gstRegistered && (
              <>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <Field label="GSTIN"><Input value={v.gstin} onChange={(e) => setV({ ...v, gstin: e.target.value })} maxLength={15} required className="uppercase" /></Field>
                  <Field label="Legal Name"><Input value={v.legalName} onChange={(e) => setV({ ...v, legalName: e.target.value })} maxLength={120} /></Field>
                  <Field label="GST Rate (%)"><Input type="number" step="0.01" min={0} max={28} value={v.gstRate} onChange={(e) => setV({ ...v, gstRate: e.target.value })} required /></Field>
                  <Field label="GST Applies From"><Input type="date" value={v.gstFrom} onChange={(e) => setV({ ...v, gstFrom: e.target.value })} required /></Field>
                </div>
                <p className="mt-3 text-sm text-muted-foreground">Menu prices don&apos;t change: they are treated as already including GST. Invoices dated from this day show the GSTIN with CGST and SGST, and the same rate is used for deliveries and memberships.</p>
                <label className="mt-4 flex items-start gap-2.5 text-sm"><input type="checkbox" checked={v.claimInputTax} onChange={(e) => setV({ ...v, claimInputTax: e.target.checked })} className="mt-0.5 h-4 w-4 accent-forest" /><span><span className="font-medium">Claim Input Credit On Purchases</span><span className="block text-muted-foreground">Restaurants charging 5% normally can&apos;t claim it; then the GST on a bill counts as part of the cost. Ask your accountant.</span></span></label>
              </>
            )}
          </section>
          <section className="rounded-xl border border-border bg-card p-5">
            <h2 className="font-serif text-xl">Lock Past Periods</h2>
            <p className="mt-1 text-sm text-muted-foreground">Once a month or year is filed, lock it. Nothing dated on or before this day can then be added, changed or deleted, orders included.</p>
            <Field label="Lock Everything Up To" className="mt-3 max-w-60"><Input type="date" value={v.lockDate} max={todayKey()} onChange={(e) => setV({ ...v, lockDate: e.target.value })} /></Field>
            {v.lockDate && <button type="button" onClick={() => setV({ ...v, lockDate: "" })} className="mt-2 text-sm font-medium text-forest hover:underline">Remove Lock</button>}
          </section>
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
          <button disabled={busy} className={btn.primary}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save Settings</button>
        </form>
      )}
    </div>
  );
}
