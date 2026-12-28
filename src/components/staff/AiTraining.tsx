"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, Pencil, Plus, RotateCcw, Send, Trash2 } from "lucide-react";
import { PillGlider, pillItem } from "@/components/staff/PillGlider";
import { api, btn, ConfirmDelete, control, Field, FormModal, Input, Notice, PageHead, useApi } from "@/components/staff/accounting/ui";

type Kind = "QA" | "FACT" | "STYLE";
type EntryRow = { id: string; kind: Kind; question: string | null; body: string; active: boolean };
type Data = { entries: EntryRow[]; used: number; limit: number; assistant: { on: boolean; label: string } };

const KINDS: Record<Kind, { tab: string; add: string; edit: string; empty: string; label: string; example: string }> = {
  QA: { tab: "Questions & Answers", add: "Add Question", edit: "Edit Question", empty: "Add the questions customers ask most, with the answer you would give.", label: "Your Answer", example: "e.g. Yes, for 20 people or more. Please call us two days ahead." },
  FACT: { tab: "Facts", add: "Add Fact", edit: "Edit Fact", empty: "Add things the assistant should know: ingredients, parking, holidays, how spicy a dish is.", label: "Fact", example: "e.g. All our curries are cooked in coconut oil." },
  STYLE: { tab: "How To Reply", add: "Add Rule", edit: "Edit Rule", empty: "Add how it should talk: greetings, words to use, things to avoid.", label: "Rule", example: "e.g. Start with Namaskaram and keep it under three sentences." },
};

export function AiTraining() {
  const { data, error, reload } = useApi<Data>("/api/admin/ai/training");
  const [kind, setKind] = useState<Kind>("QA");
  const [form, setForm] = useState<EntryRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<EntryRow | null>(null);
  const k = KINDS[kind];
  const rows = data?.entries.filter((e) => e.kind === kind) ?? [];
  const done = () => {
    setForm(null);
    setDeleting(null);
    void reload();
  };

  return (
    <div>
      <PageHead title="AI Training" about="Teach the WhatsApp assistant what to say. It uses this from the next message on.">
        <button onClick={() => setForm("new")} className={btn.primary}>
          <Plus className="h-4 w-4" /> {k.add}
        </button>
      </PageHead>
      {error && <Notice tone="bad">{error}</Notice>}
      {data && !data.assistant.on && (
        <Notice>
          {data.assistant.label} You can still add training now.{" "}
          <Link href="/admin/settings#ai" className="font-medium text-forest hover:underline">
            Set Up The Assistant →
          </Link>
        </Notice>
      )}

      <div className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <section className="min-w-0">
          <PillGlider label="Training Type" className="inline-flex bg-muted">
            {(Object.keys(KINDS) as Kind[]).map((x) => (
              <button key={x} data-on={kind === x} aria-pressed={kind === x} onClick={() => setKind(x)} className={pillItem(kind === x)}>
                {KINDS[x].tab} <span className="text-xs tabular-nums opacity-75">{data?.entries.filter((e) => e.kind === x).length ?? 0}</span>
              </button>
            ))}
          </PillGlider>
          {!data ? (
            !error && <div className="mt-4 h-48 animate-pulse rounded-xl border border-border bg-card" />
          ) : !rows.length ? (
            <p className="mt-4 rounded-xl border border-dashed border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">{k.empty}</p>
          ) : (
            <ul className="mt-4 divide-y divide-border rounded-xl border border-border bg-card">
              {rows.map((e) => (
                <li key={e.id} className="flex items-start gap-3 px-4 py-3.5 text-sm">
                  <div className={`min-w-0 flex-1 break-words ${e.active ? "" : "opacity-60"}`}>
                    {e.question && <p className="font-medium text-foreground">{e.question}</p>}
                    <p className={`whitespace-pre-wrap ${e.question ? "mt-0.5 text-muted-foreground" : "text-foreground"}`}>{e.body}</p>
                    {!e.active && <p className="mt-1 text-xs">Turned off</p>}
                  </div>
                  <button onClick={() => setForm(e)} className={btn.icon} aria-label="Edit">
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button onClick={() => setDeleting(e)} className={btn.icon} aria-label="Delete">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {data && data.used > data.limit * 0.7 && (
            <p className="mt-3 text-xs text-muted-foreground">
              {Math.round((data.used / data.limit) * 100)}% of the training space is used.
            </p>
          )}
          <div className="mt-5 space-y-1.5 text-sm text-muted-foreground">
            <p>It already knows your live menu, prices, delivery areas, times and plans, so there is no need to teach those. If they ever disagree, the live details win.</p>
            <p>Complaints, refunds, cancellations and late or missing orders always go to a person, whatever you teach here.</p>
          </div>
        </section>
        <TryBox on={!!data?.assistant.on} />
      </div>

      {form && <EntryDialog kind={form === "new" ? kind : form.kind} entry={form === "new" ? null : form} onClose={() => setForm(null)} onSaved={done} />}
      {deleting && (
        <ConfirmDelete
          title="Delete This Training?"
          onClose={() => setDeleting(null)}
          onDone={done}
          action={async () => {
            await api(`/api/admin/ai/training/${deleting.id}`, "DELETE");
            return "Training deleted";
          }}
        >
          The assistant stops using &ldquo;{(deleting.question ?? deleting.body).slice(0, 80)}&rdquo;. You can also turn it off and keep it for later.
        </ConfirmDelete>
      )}
    </div>
  );
}

function EntryDialog({ kind, entry, onClose, onSaved }: { kind: Kind; entry: EntryRow | null; onClose: () => void; onSaved: () => void }) {
  const k = KINDS[kind];
  const [question, setQuestion] = useState(entry?.question ?? "");
  const [body, setBody] = useState(entry?.body ?? "");
  const [active, setActive] = useState(entry?.active ?? true);
  return (
    <FormModal
      title={entry ? k.edit : k.add}
      submit="Save"
      onClose={onClose}
      onSaved={onSaved}
      save={async () => {
        const data = { kind, question: question || null, body, active };
        if (entry) await api(`/api/admin/ai/training/${entry.id}`, "PATCH", data);
        else await api("/api/admin/ai/training", "POST", data);
        return entry ? "Training updated" : "The assistant has learned this";
      }}
    >
      <div className="space-y-4">
        {kind === "QA" && (
          <Field label="Customer's Question">
            <Input autoFocus required maxLength={300} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="e.g. Do you take party orders?" />
          </Field>
        )}
        <Field label={k.label} hint="Customers can see what you write here in its replies, so leave out anything private.">
          <textarea autoFocus={kind !== "QA"} required maxLength={1500} rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder={k.example} className={control} />
        </Field>
        <label className="flex items-center gap-2.5 text-sm">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 accent-[var(--forest)]" /> Use This In Replies
        </label>
      </div>
    </FormModal>
  );
}

type Bubble = { mine: boolean; body: string; notes?: string[] };
type Reply = { reply: string; handoff: boolean; reason: string; safety: boolean; action: string; dishes: string[]; priceBlocked: boolean };
const ACTION: Record<string, string> = { show_menu: "Sends the menu", show_cart: "Shows their cart", checkout: "Starts checkout", clear_cart: "Empties their cart", resend_link: "Sends the payment link again" };

function notesFor(r: Reply): string[] {
  const out: string[] = [];
  if (r.handoff) out.push(`Hands over to your team${r.reason ? `: ${r.reason}` : ""}`);
  if (r.priceBlocked) out.push("It quoted a price that isn't on your menu, so that reply was replaced");
  if (r.action === "suggest" && r.dishes.length) out.push(`Suggests ${r.dishes.join(", ")}`);
  else if (r.action === "add_to_cart" && r.dishes.length) out.push(`Adds ${r.dishes.join(", ")} to the cart`);
  else if (ACTION[r.action]) out.push(ACTION[r.action]);
  return out;
}

/** A practice chat: the same assistant and rules, but nothing is sent or saved. */
function TryBox({ on }: { on: boolean }) {
  const [chat, setChat] = useState<Bubble[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const run = useRef(0);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [chat, busy, error]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    const next = [...chat, { mine: true, body }];
    const mine = ++run.current;
    setChat(next);
    setText("");
    setBusy(true);
    setError(null);
    try {
      const r = await api<Reply>("/api/admin/ai/try", "POST", { messages: next.slice(-20).map(({ mine, body }) => ({ mine, body })) });
      if (mine === run.current) setChat([...next, { mine: false, body: r.reply, notes: notesFor(r) }]);
    } catch (err) {
      if (mine !== run.current) return;
      setError(err instanceof Error ? err.message : "Could not get a reply");
      setChat(chat);
      setText(body);
    } finally {
      if (mine === run.current) setBusy(false);
    }
  }
  function reset() {
    run.current++;
    setChat([]);
    setBusy(false);
    setError(null);
  }

  return (
    <section className="flex h-[30rem] flex-col rounded-xl border border-border bg-card xl:sticky xl:top-6">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="font-serif text-xl">Try It</h2>
          <p className="text-xs text-muted-foreground">Ask as a new customer. Nothing is sent or saved.</p>
        </div>
        {chat.length > 0 && (
          <button onClick={reset} className={btn.icon} aria-label="Start Again" title="Start Again">
            <RotateCcw className="h-4 w-4" />
          </button>
        )}
      </div>
      <div ref={list} role="log" aria-label="Practice Chat" className="flex-1 space-y-2.5 overflow-y-auto bg-muted/40 p-3 text-sm">
        {!chat.length && <p className="px-4 pt-16 text-center text-muted-foreground">{on ? "Type a question a customer might ask." : "Turn the assistant on in Settings to try it here."}</p>}
        {chat.map((m, i) => (
          <div key={i} className={`flex flex-col ${m.mine ? "items-end" : "items-start"}`}>
            <p className={`max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 ${m.mine ? "bg-forest text-white" : "border border-border bg-card text-foreground"}`}>{m.body}</p>
            {m.notes?.map((n) => (
              <p key={n} className="mt-1 max-w-[85%] text-xs text-muted-foreground">
                {n}
              </p>
            ))}
          </div>
        ))}
        {busy && (
          <p className="inline-flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Thinking…
          </p>
        )}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </div>
      <form onSubmit={send} className="flex gap-2 border-t border-border p-3">
        <input value={text} disabled={!on} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder="Type a message" aria-label="Type a message" className={control} />
        <button type="submit" disabled={!on || busy || !text.trim()} className={btn.primary} aria-label="Send">
          <Send className="h-4 w-4" />
        </button>
      </form>
    </section>
  );
}
