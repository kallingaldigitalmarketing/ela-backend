"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ShieldAlert, X } from "lucide-react";
import { useApi } from "@/components/staff/accounting/ui";

const SEEN = "ela.signInAlerts.seen";

/** Blocked sign-ins and new devices, on the dashboard until someone has read them. */
export function SignInAlerts() {
  const { data } = useApi<{ alerts: { id: string; createdAt: string; summary: string | null }[] }>("/api/admin/security");
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => setSeen(localStorage.getItem(SEEN) ?? ""), []);
  const fresh = seen === null ? [] : (data?.alerts ?? []).filter((a) => a.createdAt > seen);
  if (!fresh.length) return null;

  const dismiss = () => {
    localStorage.setItem(SEEN, fresh[0].createdAt);
    setSeen(fresh[0].createdAt);
  };
  return (
    <section aria-label="Sign-In Alerts" className="mt-6 flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4">
      <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1 text-sm">
        <h2 className="font-semibold text-foreground">Sign-In Alerts</h2>
        <ul className="mt-1 space-y-1.5 text-foreground/80">
          {fresh.map((a) => (
            <li key={a.id} className="break-words">
              {a.summary} <span className="whitespace-nowrap text-xs text-muted-foreground">{new Date(a.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          <Link href="/admin/audit" className="font-medium text-forest underline underline-offset-4">Open Audit Log</Link>
          <Link href="/admin/staff" className="font-medium text-forest underline underline-offset-4">Change Password</Link>
        </div>
      </div>
      <button onClick={dismiss} aria-label="Dismiss alerts" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-destructive/10">
        <X className="h-4 w-4" />
      </button>
    </section>
  );
}
