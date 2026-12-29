"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, CalendarCheck, Check, ChevronDown, Crown, FileText, IndianRupee, LifeBuoy, MapPin, MessageCircle, Pencil, Phone, PhoneCall, PhoneMissed, Pin, ShoppingBag, StickyNote, Trash2 } from "lucide-react";
import { inr } from "@/lib/utils";
import { PillGlider, pillItem } from "@/components/staff/PillGlider";
import { api, btn, ConfirmDelete, dmy, Figures, Notice, todayKey, useApi } from "@/components/staff/accounting/ui";
import { CallDialog, dayOf, DetailsDialog, initials, NoteDialog, showPhone, timeOf, type Activity, type ActivityEvent } from "./dialogs";
import { Tag } from "./CrmBoard";

type Message = { id: string; at: string; mine: boolean; who: string; body: string; failed?: boolean };
type Kind = "order" | "payment" | "member" | "whatsapp" | "support" | "call" | "note";
type Event = { id: string; kind: Kind; at: string; title: string; detail?: string | null; amount?: number; href?: string; bad?: boolean; messages?: Message[]; activity?: Activity };
type Card = {
  id: string | null;
  phone: string;
  name: string | null;
  registered: boolean;
  address: string | null;
  notes: string | null;
  since: string | null;
  lastLoginAt: string | null;
  orders: number;
  spent: number;
  average: number;
  lastOrderAt: string | null;
  membership: { plan: string; status: string; renewsAt: string | null } | null;
  chat: { unread: number; truncated: boolean } | null;
  events: Event[];
};

const TABS: [string, string, Kind[]][] = [
  ["all", "Everything", []],
  ["order", "Orders", ["order"]],
  ["payment", "Payments", ["payment"]],
  ["whatsapp", "WhatsApp", ["whatsapp"]],
  ["call", "Calls", ["call"]],
  ["support", "Complaints", ["support"]],
  ["member", "Membership", ["member"]],
  ["note", "Notes", ["note"]],
];
const ICON = { order: ShoppingBag, payment: IndianRupee, member: Crown, whatsapp: MessageCircle, support: LifeBuoy, call: PhoneCall, note: StickyNote };
const PAGE = 60;

export function CustomerCard({ phone }: { phone: string }) {
  const { data, error, reload } = useApi<{ card: Card }>(`/api/admin/crm/card/${encodeURIComponent(phone)}`);
  const [tab, setTab] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const [dialog, setDialog] = useState<"call" | "note" | "details" | null>(null);
  const [editing, setEditing] = useState<Event | null>(null);
  const [deleting, setDeleting] = useState<Event | null>(null);

  const back = (
    <Link href="/admin/crm" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" /> All Customers
    </Link>
  );
  if (error && !data) return <div>{back}<Notice tone="bad">{error}</Notice></div>;
  if (!data) return <div>{back}<div className="mt-4 h-96 animate-pulse rounded-xl border border-border bg-card" /></div>;
  const c = data.card;
  const kinds = TABS.find((t) => t[0] === tab)![2];
  const events = c.events.filter((e) => !kinds.length || kinds.includes(e.kind));
  const due = c.events.filter((e) => e.activity?.followUpOn && !e.activity.followUpDone).sort((a, b) => a.activity!.followUpOn!.localeCompare(b.activity!.followUpOn!));
  const done = () => {
    setDialog(null);
    setEditing(null);
    setDeleting(null);
    void reload();
  };
  async function tick(e: Event) {
    try {
      await api(`/api/admin/crm/activity/${e.id}`, "PATCH", { followUpDone: true });
      toast.success("Follow-up done");
      void reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    }
  }

  return (
    <div>
      {back}
      <div className="mt-3 rounded-xl border border-border bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
          <div className="flex min-w-0 flex-1 basis-64 items-center gap-4">
            <span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-forest text-lg font-semibold text-white">
              {initials(c.name)}
            </span>
            <div className="min-w-0">
              <h1 className="break-words font-serif text-3xl normal-case leading-tight text-foreground">{c.name || "Unknown Name"}</h1>
              <a href={`tel:+${c.phone}`} className="text-sm tabular-nums text-muted-foreground hover:text-foreground hover:underline">
                {showPhone(c.phone)}
              </a>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setDialog("call")} className={btn.primary}>
              <PhoneCall className="h-4 w-4" /> Log Call
            </button>
            <button onClick={() => setDialog("note")} className={btn.plain}>
              <StickyNote className="h-4 w-4" /> Add Note
            </button>
            <Link href={`/admin/whatsapp?phone=${c.phone}`} className={btn.plain}>
              <MessageCircle className="h-4 w-4" /> WhatsApp
            </Link>
            <button onClick={() => setDialog("details")} className={btn.plain}>
              <Pencil className="h-4 w-4" /> Edit
            </button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
          {c.address && (
            <span className="inline-flex items-start gap-1.5">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0" /> {c.address}
            </span>
          )}
          {c.since && <span>First seen {dmy(dayOf(c.since))}</span>}
          {c.lastLoginAt && <span>Last login {dmy(dayOf(c.lastLoginAt))}</span>}
          <span className="flex flex-wrap gap-1.5 text-xs">
            {c.membership && (
              <Tag tone="gold" icon={Crown}>
                {c.membership.plan}
                {c.membership.status === "PAUSED" ? " (Paused)" : c.membership.renewsAt ? ` · Renews ${dmy(dayOf(c.membership.renewsAt))}` : ""}
              </Tag>
            )}
            {!!c.chat?.unread && <Tag tone="bad" icon={MessageCircle}>{c.chat.unread} Unread</Tag>}
            {!c.registered && <Tag>Not Signed Up</Tag>}
          </span>
        </div>
        {c.notes && (
          <p className="mt-4 flex items-start gap-2 whitespace-pre-wrap rounded-lg bg-gold/10 px-3 py-2.5 text-sm text-foreground">
            <Pin className="mt-0.5 h-4 w-4 shrink-0" /> <span className="min-w-0 break-words">{c.notes}</span>
          </p>
        )}
      </div>

      <Figures
        items={[
          { label: "Total Spent", value: inr(c.spent) },
          { label: "Orders", value: String(c.orders) },
          { label: "Average Order", value: c.average ? inr(c.average) : "—" },
          { label: "Last Order", value: c.lastOrderAt ? dmy(dayOf(c.lastOrderAt)) : "—" },
        ]}
      />

      {due.length > 0 && (
        <section className="mt-6 rounded-xl border border-gold/50 bg-gold/10 p-4">
          <h2 className="font-serif text-xl">Follow-Ups</h2>
          <ul className="mt-2 divide-y divide-gold/30">
            {due.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <span className={`font-medium ${e.activity!.followUpOn! <= todayKey() ? "text-destructive" : ""}`}>{dmy(e.activity!.followUpOn!)}</span>
                  <p className="break-words text-foreground/80">{e.detail || e.title}</p>
                </div>
                <button onClick={() => tick(e)} className={`${btn.plain} shrink-0`}>
                  <Check className="h-4 w-4" /> Done
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <h2 className="mt-8 font-serif text-2xl">History</h2>
      <PillGlider label="History Filter" className="mt-3 inline-flex bg-muted">
        {TABS.map(([key, label, k]) => {
          const n = c.events.filter((e) => !k.length || k.includes(e.kind)).length;
          return (
            <button key={key} data-on={tab === key} aria-pressed={tab === key} onClick={() => { setTab(key); setShown(PAGE); }} className={pillItem(tab === key)}>
              {label} <span className="text-xs tabular-nums opacity-75">{n}</span>
            </button>
          );
        })}
      </PillGlider>
      {!events.length ? (
        <p className="mt-4 rounded-xl border border-dashed border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">Nothing here yet.</p>
      ) : (
        <ol className="mt-4 divide-y divide-border rounded-xl border border-border bg-card">
          {events.slice(0, shown).map((e, i) => (
            <Entry key={e.id} e={e} newDay={i === 0 || dayOf(events[i - 1].at) !== dayOf(e.at)} onEdit={() => setEditing(e)} onDelete={() => setDeleting(e)} />
          ))}
        </ol>
      )}
      {events.length > shown && (
        <div className="mt-4 text-center">
          <button onClick={() => setShown(shown + PAGE)} className={btn.plain}>
            Show Older ({events.length - shown})
          </button>
        </div>
      )}
      {c.chat?.truncated && ["all", "whatsapp"].includes(tab) && <p className="mt-3 text-center text-xs text-muted-foreground">Showing the latest 1,000 chat messages.</p>}

      {dialog === "call" && <CallDialog phone={c.phone} name={c.name} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog === "note" && <NoteDialog phone={c.phone} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog === "details" && <DetailsDialog card={c} onClose={() => setDialog(null)} onSaved={done} />}
      {editing?.kind === "call" && <CallDialog phone={c.phone} edit={editing as ActivityEvent} onClose={() => setEditing(null)} onSaved={done} />}
      {editing?.kind === "note" && <NoteDialog phone={c.phone} edit={editing as ActivityEvent} onClose={() => setEditing(null)} onSaved={done} />}
      {deleting && (
        <ConfirmDelete
          title={deleting.kind === "call" ? "Delete This Call?" : "Delete This Note?"}
          onClose={() => setDeleting(null)}
          onDone={done}
          action={async () => {
            await api(`/api/admin/crm/activity/${deleting.id}`, "DELETE");
            return deleting.kind === "call" ? "Call deleted" : "Note deleted";
          }}
        >
          It is removed from this customer&apos;s card. A copy stays in Audit.
        </ConfirmDelete>
      )}
    </div>
  );
}

function Entry({ e, newDay, onEdit, onDelete }: { e: Event; newDay: boolean; onEdit: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const Icon = e.kind === "call" && e.bad ? PhoneMissed : e.kind === "call" && e.activity?.channel === "PHONE" ? Phone : ICON[e.kind];
  const a = e.activity;
  const thread = e.messages?.length ? e.messages : null;
  return (
    <li>
      {newDay && <div className="bg-muted/50 px-4 py-1.5 text-xs font-medium text-muted-foreground first:rounded-t-xl">{dmy(dayOf(e.at))}</div>}
      <div className="flex gap-3 px-4 py-3.5 text-sm">
        <span aria-hidden className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ${e.bad ? "bg-destructive/10 text-destructive" : e.kind === "whatsapp" ? "bg-[#25D366]/15 text-[#128C7E]" : "bg-forest/10 text-forest"}`}>
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="font-medium text-foreground">{e.title}</span>
              <span className="ml-2 whitespace-nowrap text-xs text-muted-foreground">{timeOf(e.at)}</span>
            </div>
            {e.amount !== undefined && <span className={`shrink-0 font-medium tabular-nums ${e.bad ? "text-muted-foreground" : ""}`}>{e.amount < 0 ? `−${inr(-e.amount)}` : inr(e.amount)}</span>}
          </div>
          {e.detail && <p className={`mt-0.5 break-words text-muted-foreground ${thread ? "line-clamp-1" : "whitespace-pre-wrap"}`}>{e.detail}</p>}
          {a && (
            <p className="mt-1 text-xs text-muted-foreground">
              {[a.minutes ? `${a.minutes} min` : null, a.by ? `Logged by ${a.by}` : null].filter(Boolean).join(" · ")}
              {a.followUpOn && (
                <span className="ml-2 inline-flex items-center gap-1">
                  <CalendarCheck className="h-3 w-3" /> {a.followUpDone ? "Followed up" : `Follow up ${dmy(a.followUpOn)}`}
                </span>
              )}
            </p>
          )}
          {(thread || e.href || a) && (
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
              {thread && (
                <button onClick={() => setOpen(!open)} aria-expanded={open} className="inline-flex items-center gap-1 py-1 text-xs font-medium text-forest hover:underline">
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} /> {open ? "Hide Messages" : `Show ${thread.length} Message${thread.length > 1 ? "s" : ""}`}
                </button>
              )}
              {e.href && (
                <Link href={e.href} target={e.kind === "support" ? undefined : "_blank"} className="inline-flex items-center gap-1 py-1 text-xs font-medium text-forest hover:underline">
                  <FileText className="h-3.5 w-3.5" /> {e.kind === "support" ? "Open Support" : "Invoice"}
                </Link>
              )}
              {a && (
                <>
                  <button onClick={onEdit} className="inline-flex items-center gap-1 py-1 text-xs font-medium text-forest hover:underline">
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </button>
                  <button onClick={onDelete} className="inline-flex items-center gap-1 py-1 text-xs font-medium text-destructive hover:underline">
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </button>
                </>
              )}
            </div>
          )}
          {open && thread && (
            <ul className="mt-2 max-h-[28rem] space-y-2 overflow-y-auto rounded-lg bg-muted/50 p-3">
              {thread.map((m) => (
                <li key={m.id} className={`flex ${m.mine ? "justify-end" : ""}`}>
                  <div className={`max-w-[85%] rounded-xl px-3 py-2 ${m.mine ? "bg-forest/15" : "bg-card"}`}>
                    <div className="text-xs text-muted-foreground">
                      {m.who} · {timeOf(m.at)}
                      {m.failed && <span className="text-destructive"> · Not sent</span>}
                    </div>
                    <p className="whitespace-pre-wrap break-words text-foreground">{m.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </li>
  );
}
