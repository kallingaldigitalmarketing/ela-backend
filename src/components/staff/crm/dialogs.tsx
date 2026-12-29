"use client";

import { useRef, useState } from "react";
import { api, control, dmy, Field, FormModal, Input, Select, todayKey } from "@/components/staff/accounting/ui";

const IST = "Asia/Kolkata";
export const when = (d: string) => new Date(d).toLocaleString("en-IN", { timeZone: IST, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
export const timeOf = (d: string) => new Date(d).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" });
export const dayOf = (d: string) => new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(new Date(d));
/** "+91 98470 00006" for Indian numbers. */
export const showPhone = (p: string) => (/^91\d{10}$/.test(p) ? `+91 ${p.slice(2, 7)} ${p.slice(7)}` : `+${p}`);
export const initials = (name: string | null) => (name ?? "").replace(/[^\p{L}\p{M}\s]/gu, "").trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]?.toUpperCase() ?? "").join("") || "#";
/** A moment as the value of a datetime-local box, in India time. */
const localValue = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d).replace(" ", "T");

export type Activity = { direction: string | null; channel: string | null; outcome: string | null; minutes: number | null; body: string | null; followUpOn: string | null; followUpDone: boolean; by: string | null };
export type ActivityEvent = { id: string; at: string; activity: Activity };

function FollowUp({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Follow Up On (Optional)" hint={value ? `It shows as due in the CRM on ${dmy(value)}.` : "Pick a day to be reminded."}>
      <Input type="date" min={value && value < todayKey() ? value : todayKey()} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

/** Log a call, or change one. Without a phone number it asks for one first. */
export function CallDialog({ phone, name, edit, onClose, onSaved }: { phone?: string; name?: string | null; edit?: ActivityEvent; onClose: () => void; onSaved: (phone: string) => void }) {
  const a = edit?.activity;
  const [number, setNumber] = useState("");
  const [who, setWho] = useState("");
  const [direction, setDirection] = useState(a?.direction ?? "INCOMING");
  const [channel, setChannel] = useState(a?.channel ?? "WHATSAPP");
  const [outcome, setOutcome] = useState(a?.outcome ?? "ANSWERED");
  const [at, setAt] = useState(localValue(edit ? new Date(edit.at) : new Date()));
  const [minutes, setMinutes] = useState(a?.minutes != null ? String(a.minutes) : "");
  const [body, setBody] = useState(a?.body ?? "");
  const [followUpOn, setFollowUpOn] = useState(a?.followUpOn ?? "");
  const saved = useRef(phone ?? "");
  return (
    <FormModal
      title={edit ? "Edit Call" : phone ? `Log A Call${name ? ` With ${name}` : ""}` : "Log A Call"}
      submit={edit ? "Save Call" : "Log Call"}
      onClose={onClose}
      onSaved={() => onSaved(saved.current)}
      save={async () => {
        const data = { kind: "CALL", direction, channel, outcome, at: `${at.slice(0, 16)}:00+05:30`, minutes: outcome === "ANSWERED" && minutes ? Number(minutes) : null, body, followUpOn: followUpOn || null };
        if (edit) await api(`/api/admin/crm/activity/${edit.id}`, "PATCH", data);
        else saved.current = (await api<{ phone: string }>("/api/admin/crm/activity", "POST", { ...data, phone: phone ?? number, name: who || null })).phone;
        return edit ? "Call updated" : "Call logged";
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {!phone && !edit && (
          <>
            <Field label="Phone Number" hint="A number already in the CRM uses its existing card.">
              <Input type="tel" required autoFocus value={number} onChange={(e) => setNumber(e.target.value)} placeholder="98470 00000" />
            </Field>
            <Field label="Name (If New)">
              <Input value={who} maxLength={80} onChange={(e) => setWho(e.target.value)} />
            </Field>
          </>
        )}
        <Field label="Called On">
          <Select value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="WHATSAPP">WhatsApp</option>
            <option value="PHONE">Phone</option>
          </Select>
        </Field>
        <Field label="Who Called">
          <Select value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="INCOMING">Customer Called Us</option>
            <option value="OUTGOING">We Called Them</option>
          </Select>
        </Field>
        <Field label="Result">
          <Select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            <option value="ANSWERED">Spoke</option>
            <option value="MISSED">{direction === "INCOMING" ? "Missed" : "No Answer"}</option>
          </Select>
        </Field>
        <Field label="When">
          <Input type="datetime-local" required value={at} max={localValue(new Date())} onChange={(e) => setAt(e.target.value)} />
        </Field>
        {outcome === "ANSWERED" && (
          <Field label="Length In Minutes (Optional)">
            <Input inputMode="numeric" value={minutes} onChange={(e) => /^\d{0,3}$/.test(e.target.value) && setMinutes(e.target.value)} />
          </Field>
        )}
        <FollowUp value={followUpOn} onChange={setFollowUpOn} />
        <Field label="What Was Said" className="sm:col-span-2">
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={2000} className={control} />
        </Field>
      </div>
    </FormModal>
  );
}

export function NoteDialog({ phone, edit, onClose, onSaved }: { phone: string; edit?: ActivityEvent; onClose: () => void; onSaved: () => void }) {
  const [body, setBody] = useState(edit?.activity.body ?? "");
  const [followUpOn, setFollowUpOn] = useState(edit?.activity.followUpOn ?? "");
  return (
    <FormModal
      title={edit ? "Edit Note" : "Add Note"}
      submit="Save Note"
      onClose={onClose}
      onSaved={onSaved}
      save={async () => {
        const data = { kind: "NOTE", body, followUpOn: followUpOn || null };
        if (edit) await api(`/api/admin/crm/activity/${edit.id}`, "PATCH", data);
        else await api("/api/admin/crm/activity", "POST", { ...data, phone });
        return "Note saved";
      }}
    >
      <div className="space-y-4">
        <Field label="Note" hint="Only admins see this. The AI assistant never does.">
          <textarea autoFocus required value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={2000} className={control} />
        </Field>
        <FollowUp value={followUpOn} onChange={setFollowUpOn} />
      </div>
    </FormModal>
  );
}

/** Name, address and the note pinned to the top of the card. */
export function DetailsDialog({ card, onClose, onSaved }: { card: { id: string | null; phone: string; name: string | null; address: string | null; notes: string | null }; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(card.name ?? "");
  const [address, setAddress] = useState(card.address ?? "");
  const [notes, setNotes] = useState(card.notes ?? "");
  return (
    <FormModal
      title="Edit Details"
      submit="Save Details"
      onClose={onClose}
      onSaved={onSaved}
      save={async () => {
        const id = card.id ?? (await api<{ customer: { id: string } }>("/api/admin/crm", "POST", { phone: card.phone, name: name || null })).customer.id;
        await api(`/api/admin/crm/${id}`, "PATCH", { ...(name.trim() ? { name } : {}), address: address.trim() || null, notes: notes.trim() || null });
        return "Details saved";
      }}
    >
      <div className="space-y-4">
        <Field label="Name">
          <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Address">
          <Input value={address} maxLength={500} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <Field label="Pinned Note" hint="Stays at the top of the card, e.g. allergies or gate directions. Only admins see it.">
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={2000} className={control} />
        </Field>
      </div>
    </FormModal>
  );
}

/** Adds a customer by hand, or opens the card that number already has. */
export function AddCustomerDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (phone: string) => void }) {
  const [number, setNumber] = useState("");
  const [name, setName] = useState("");
  const saved = useRef("");
  return (
    <FormModal
      title="Add Customer"
      submit="Add Customer"
      size="sm"
      onClose={onClose}
      onSaved={() => onSaved(saved.current)}
      save={async () => {
        const d = await api<{ customer: { phone: string }; created: boolean }>("/api/admin/crm", "POST", { phone: number, name: name || null });
        saved.current = d.customer.phone;
        return d.created ? "Customer added" : "This number already has a card, so we opened it";
      }}
    >
      <div className="space-y-4">
        <Field label="Phone Number">
          <Input type="tel" required autoFocus value={number} onChange={(e) => setNumber(e.target.value)} placeholder="98470 00000" />
        </Field>
        <Field label="Name">
          <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>
    </FormModal>
  );
}
