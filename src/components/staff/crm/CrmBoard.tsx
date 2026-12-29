"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarClock, Crown, Download, LifeBuoy, MessageCircle, Phone, PhoneCall, UserPlus } from "lucide-react";
import { inr } from "@/lib/utils";
import { downloadCsv } from "@/lib/export";
import { ExportMenu } from "@/components/staff/ExportMenu";
import { PillGlider, pillItem } from "@/components/staff/PillGlider";
import { btn, dmy, Notice, PageHead, SearchBox, todayKey, useApi } from "@/components/staff/accounting/ui";
import { AddCustomerDialog, CallDialog, dayOf, initials, showPhone } from "./dialogs";

type Row = {
  id: string | null;
  phone: string;
  name: string | null;
  registered: boolean;
  address: string | null;
  createdAt: string | null;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
  totalOrders: number;
  currentOrders: number;
  totalSpent: number;
  lastOrderAt: string | null;
  preferredMethod: string;
  subscriptionStatus: string;
  planName: string | null;
  renewsAt: string | null;
  subscriptionPaid: number;
  hasChat: boolean;
  unread: number;
  calls: number;
  openTickets: number;
  followUpOn: string | null;
  followUpDue: boolean;
};

const METHOD: Record<string, string> = { razorpay: "Online", cashfree: "Online", cod: "Cash", manual: "Manual", subscription: "Meal Plan" };
const day = (d: string | null) => (d ? dmy(dayOf(d)) : "—");
const quiet = (r: Row) => !!r.lastOrderAt && Date.now() - Date.parse(r.lastOrderAt) > 30 * 86_400_000;
const FILTERS: [string, string, (r: Row) => boolean][] = [
  ["all", "All", () => true],
  ["due", "Follow-Up Due", (r) => r.followUpDue],
  ["repeat", "Repeat Customers", (r) => r.totalOrders > 1],
  ["members", "Members", (r) => r.subscriptionStatus === "ACTIVE"],
  ["quiet", "No Order In 30 Days", quiet],
  ["none", "Never Ordered", (r) => r.totalOrders === 0],
];
const PAGE = 48;

export function CrmBoard() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const [dialog, setDialog] = useState<"add" | "call" | null>(null);
  const { data, error, loading } = useApi<{ customers: Row[] }>(`/api/admin/crm?q=${encodeURIComponent(q)}`, q ? 250 : 0);
  const all = data?.customers ?? [];
  const rows = all.filter(FILTERS.find((f) => f[0] === filter)![2]);
  const open = (phone: string) => router.push(`/admin/crm/${phone}`);

  function exportCsv() {
    if (!rows.length) return toast.error("Nothing to export");
    downloadCsv(
      `customers-${todayKey()}.csv`,
      rows.map((c) => ({
        Name: c.name || "",
        Phone: c.phone,
        Address: c.address || "",
        "First Seen": day(c.createdAt),
        "Total Orders": c.totalOrders,
        "Total Spent": c.totalSpent,
        "Preferred Payment": METHOD[c.preferredMethod] || c.preferredMethod,
        "Last Order": day(c.lastOrderAt),
        "Last Login": day(c.lastLoginAt),
        Calls: c.calls,
        "Follow Up": c.followUpOn ? dmy(c.followUpOn) : "",
        Membership: c.subscriptionStatus === "ACTIVE" ? c.planName || "Active" : c.subscriptionStatus === "NONE" ? "" : c.subscriptionStatus,
        "Renewal Date": day(c.renewsAt),
        "Membership Paid": c.subscriptionPaid,
      })),
    );
  }

  return (
    <div>
      <PageHead title="CRM" about="One card per phone number, with everything that has happened with that customer.">
        <button onClick={() => setDialog("add")} className={btn.plain}>
          <UserPlus className="h-4 w-4" /> Add Customer
        </button>
        <button onClick={() => setDialog("call")} className={btn.primary}>
          <PhoneCall className="h-4 w-4" /> Log A Call
        </button>
      </PageHead>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={(v) => { setQ(v); setShown(PAGE); }} placeholder="Name or phone number" />
        <button onClick={exportCsv} className={btn.plain}>
          <Download className="h-4 w-4" /> Filtered CSV
        </button>
        <ExportMenu type="customers" label="Export All" />
      </div>

      <PillGlider label="Customer Filter" className="mt-4 inline-flex bg-muted">
        {FILTERS.map(([key, label, test]) => (
          <button key={key} data-on={filter === key} aria-pressed={filter === key} onClick={() => { setFilter(key); setShown(PAGE); }} className={pillItem(filter === key)}>
            {label} <span className="text-xs tabular-nums opacity-75">{all.filter(test).length}</span>
          </button>
        ))}
      </PillGlider>

      {error ? (
        <Notice tone="bad">{error}</Notice>
      ) : !data ? (
        <div className="mt-4 h-64 animate-pulse rounded-xl border border-border bg-card" />
      ) : !rows.length ? (
        <div className="mt-4 rounded-xl border border-dashed border-border bg-card px-6 py-14 text-center text-sm text-muted-foreground">
          {q ? "Nobody matches that name or number." : filter === "due" ? "No follow-ups are due. Set one when you log a call or add a note." : "No customers here yet."}
        </div>
      ) : (
        <>
          <ul className={`mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3 ${loading ? "opacity-70" : ""}`}>
            {rows.slice(0, shown).map((r) => (
              <li key={r.phone}>
                <PersonCard r={r} />
              </li>
            ))}
          </ul>
          {rows.length > shown && (
            <div className="mt-5 text-center">
              <button onClick={() => setShown(shown + PAGE)} className={btn.plain}>
                Show More ({rows.length - shown})
              </button>
            </div>
          )}
        </>
      )}

      {dialog === "add" && <AddCustomerDialog onClose={() => setDialog(null)} onSaved={open} />}
      {dialog === "call" && <CallDialog onClose={() => setDialog(null)} onSaved={open} />}
    </div>
  );
}

function PersonCard({ r }: { r: Row }) {
  return (
    <Link href={`/admin/crm/${r.phone}`} className="sentence flex h-full flex-col rounded-xl border border-border bg-card p-4 transition-colors hover:border-forest/40">
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-forest/10 text-sm font-semibold text-forest">
          {initials(r.name)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-foreground">{r.name || showPhone(r.phone)}</div>
          <div className="text-sm tabular-nums text-muted-foreground">{showPhone(r.phone)}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className="font-semibold tabular-nums text-foreground">{inr(r.totalSpent)}</div>
          <div className="text-xs text-muted-foreground">{r.totalOrders === 1 ? "1 order" : `${r.totalOrders} orders`}</div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
        {r.followUpOn && (
          <Tag tone={r.followUpDue ? "bad" : "plain"} icon={CalendarClock}>
            Follow Up {dmy(r.followUpOn).slice(0, 6)}
          </Tag>
        )}
        {r.currentOrders > 0 && <Tag tone="good">{r.currentOrders} Active Now</Tag>}
        {r.subscriptionStatus === "ACTIVE" && <Tag tone="gold" icon={Crown}>{r.planName}</Tag>}
        {r.openTickets > 0 && <Tag tone="bad" icon={LifeBuoy}>{r.openTickets} Open Complaint{r.openTickets > 1 ? "s" : ""}</Tag>}
        {r.hasChat && <Tag icon={MessageCircle}>{r.unread ? `${r.unread} Unread` : "WhatsApp"}</Tag>}
        {r.calls > 0 && <Tag icon={Phone}>{r.calls} Call{r.calls > 1 ? "s" : ""}</Tag>}
        {!r.registered && <Tag>Not Signed Up</Tag>}
      </div>
      <div className="mt-auto pt-3 text-xs text-muted-foreground">Last activity {day(r.lastActivityAt)}</div>
    </Link>
  );
}

const TONE = { plain: "bg-muted text-foreground/80", good: "bg-forest/10 text-forest", bad: "bg-destructive/10 text-destructive", gold: "bg-gold/20 text-[oklch(0.45_0.1_70)]" };
export function Tag({ tone = "plain", icon: Icon, children }: { tone?: keyof typeof TONE; icon?: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${TONE[tone]}`}>
      {Icon && <Icon className="h-3 w-3" />} {children}
    </span>
  );
}
