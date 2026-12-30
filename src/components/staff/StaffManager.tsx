"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { KeyRound, UserPlus, Trash2, Loader2, User } from "lucide-react";

type Staff = { id: string; username: string; name: string | null; active: boolean; createdAt: string };

export function StaffManager() {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ name: "", username: "", password: "" });
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<string | null>(null);
  const [fresh, setFresh] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/staff", { cache: "no-store" });
      if (res.ok) setStaff((await res.json()).staff);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await fetch("/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create");
      toast.success(`Kitchen account "${data.staff.username}" created`);
      setForm({ name: "", username: "", password: "" });
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setCreating(false);
    }
  }

  async function remove(s: Staff) {
    if (!confirm(`Remove kitchen account "${s.username}"?`)) return;
    setStaff((prev) => prev.filter((x) => x.id !== s.id));
    const res = await fetch(`/api/staff/${s.id}`, { method: "DELETE" });
    if (res.ok) toast.success("Removed");
    else {
      toast.error("Could not remove");
      load();
    }
  }

  async function reset(e: React.FormEvent, s: Staff) {
    e.preventDefault();
    const res = await fetch(`/api/staff/${s.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: fresh }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return toast.error(data.error || "Could not set the password");
    toast.success(`New password set. "${s.username}" has been signed out everywhere.`);
    setResetting(null);
    setFresh("");
  }

  return (
    <div>
      <h1 className="font-serif text-3xl text-foreground">Kitchen Staff</h1>
      <p className="mt-1 text-sm text-muted-foreground">Create login accounts for kitchen staff. They can update order statuses.</p>

      <div className="mt-6 grid gap-8 lg:grid-cols-5">
        <form onSubmit={create} className="lg:col-span-2 rounded-3xl border border-border bg-card p-6 shadow-soft h-fit">
          <h2 className="font-serif text-xl text-foreground">Add kitchen staff</h2>
          <div className="mt-4 space-y-3">
            <label className="block">
              <span className="text-xs text-muted-foreground">Name (Optional)</span>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-gold/60" />
            </label>
            <label className="block">
              <span className="text-xs text-muted-foreground">Username</span>
              <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoCapitalize="none" required className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-gold/60" />
            </label>
            <label className="block">
              <span className="text-xs text-muted-foreground">Password (Min 10 Chars)</span>
              <input type="text" autoComplete="off" minLength={10} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-gold/60" />
            </label>
          </div>
          <button type="submit" disabled={creating} className="mt-5 w-full inline-flex items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60">
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} Create account
          </button>
          <p className="mt-3 text-xs text-muted-foreground">Share these credentials with the staff member. They log in at <span className="text-forest">/staff/login</span>.</p>
        </form>

        <div className="lg:col-span-3 space-y-3">
          {loading ? (
            <div className="text-muted-foreground">Loading…</div>
          ) : staff.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center text-muted-foreground">No kitchen staff yet.</div>
          ) : (
            staff.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-card p-4">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-forest/10 text-forest">
                  <User className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-foreground">{s.name || s.username}</div>
                  <div className="text-xs text-muted-foreground">@{s.username} · added {new Date(s.createdAt).toLocaleDateString("en-IN")}</div>
                </div>
                <button onClick={() => (setResetting(resetting === s.id ? null : s.id), setFresh(""))} className="h-9 w-9 inline-flex items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Set New Password" title="Set New Password">
                  <KeyRound className="h-4 w-4" />
                </button>
                <button onClick={() => remove(s)} className="h-9 w-9 inline-flex items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label="Remove">
                  <Trash2 className="h-4 w-4" />
                </button>
                {resetting === s.id && (
                  <form onSubmit={(e) => reset(e, s)} className="flex w-full flex-wrap gap-2">
                    <input type="text" autoComplete="off" minLength={10} required autoFocus value={fresh} onChange={(e) => setFresh(e.target.value)} placeholder="New password (min 10 characters)" aria-label={`New password for ${s.username}`} className="min-w-0 flex-1 basis-52 rounded-xl border border-input bg-background px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-gold/60" />
                    <button type="submit" className="rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90">Set Password</button>
                  </form>
                )}
              </div>
            ))
          )}
        </div>
      </div>
      <MyPassword />
    </div>
  );
}

/** The signed-in administrator's own password. */
function MyPassword() {
  const [f, setF] = useState({ current: "", password: "", again: "" });
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (f.password !== f.again) return toast.error("The new passwords don't match");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/staff/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ current: f.current, password: f.password }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not change the password");
      toast.success("Password changed. Your other devices have been signed out.");
      setF({ current: "", password: "", again: "" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof typeof f, label: string, autoComplete: string) => (
    <label className="block">
      <span className="text-xs text-muted-foreground">{label}</span>
      <input type="password" autoComplete={autoComplete} minLength={key === "current" ? undefined : 10} required value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-gold/60" />
    </label>
  );
  return (
    <form onSubmit={save} className="mt-8 rounded-3xl border border-border bg-card p-6 shadow-soft">
      <h2 className="font-serif text-xl text-foreground">My Password</h2>
      <p className="mt-1 text-sm text-muted-foreground">Changing it signs you out on every other device.</p>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        {field("current", "Current Password", "current-password")}
        {field("password", "New Password (Min 10 Chars)", "new-password")}
        {field("again", "New Password Again", "new-password")}
      </div>
      <button type="submit" disabled={busy} className="mt-5 inline-flex items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} Change Password
      </button>
    </form>
  );
}
