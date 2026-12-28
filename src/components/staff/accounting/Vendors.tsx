"use client";

import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api, btn, CardRow, ConfirmDelete, DataTable, Field, FormModal, Input, PageHead, rs, SearchBox, Select, useApi } from "./ui";

type Vendor = { id: string; name: string; phone: string | null; email: string | null; gstin: string | null; address: string | null; notes: string | null; active: boolean; payable: number; spent: number; used: boolean };
const useVendors = () => useApi<{ vendors: Vendor[] }>("vendors");

/** A vendor picker that can also add a vendor on the spot. */
export function VendorSelect({ value, onChange, required }: { value: string; onChange: (id: string) => void; required?: boolean }) {
  const { data, reload } = useVendors();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <span className="flex gap-2">
        <Select value={value} onChange={(e) => onChange(e.target.value)} required={required} aria-label="Vendor">
          <option value="">{required ? "Choose a vendor" : "No vendor"}</option>
          {(data?.vendors ?? []).filter((v) => v.active || v.id === value).map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </Select>
        <button type="button" onClick={(e) => { e.preventDefault(); setAdding(true); }} className={`${btn.plain} shrink-0 px-3!`} aria-label="Add Vendor">
          <Plus className="h-4 w-4" />
        </button>
      </span>
      {adding && (
        // The dialog is drawn inside another form's React tree; keep its submit to itself.
        <span onSubmit={(e) => e.stopPropagation()}>
          <VendorForm row={null} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); void reload().then(() => onChange(id)); }} />
        </span>
      )}
    </>
  );
}

export function Vendors() {
  const { data, loading, error, reload } = useVendors();
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Vendor | "new" | null>(null);
  const [removing, setRemoving] = useState<Vendor | null>(null);
  const needle = q.trim().toLowerCase();
  const done = () => {
    setEditing(null);
    setRemoving(null);
    void reload();
  };
  return (
    <div>
      <PageHead title="Vendors" about="The shops and suppliers you buy from.">
        <button onClick={() => setEditing("new")} className={btn.primary}>
          <Plus className="h-4 w-4" /> New Vendor
        </button>
      </PageHead>
      <div className="mt-5">
        <SearchBox value={q} onChange={setQ} placeholder="Name, phone or GSTIN" />
      </div>
      <DataTable
        rows={data?.vendors.filter((v) => !needle || [v.name, v.phone, v.gstin].some((x) => x?.toLowerCase().includes(needle)))}
        loading={loading}
        error={error}
        rowKey={(v) => v.id}
        onRow={setEditing}
        empty="No vendors yet."
        columns={[
          { label: "Vendor", cell: (v) => <button onClick={() => setEditing(v)} className="font-medium text-forest hover:underline">{v.name}</button> },
          { label: "Phone", cell: (v) => v.phone ?? "—", className: "text-muted-foreground" },
          { label: "GSTIN", cell: (v) => v.gstin ?? "—", className: "hidden text-muted-foreground lg:table-cell" },
          { label: "In Use", cell: (v) => (v.active ? "Yes" : "No"), className: "hidden text-muted-foreground lg:table-cell" },
          { label: "Total Bought", cell: (v) => rs(v.spent), right: true },
          { label: "Payable", cell: (v) => (v.payable ? <span className="font-medium">{rs(v.payable)}</span> : "—"), right: true },
        ]}
        card={(v) => <CardRow title={v.name} amount={v.payable ? rs(v.payable) : "—"} meta={[v.phone, `${rs(v.spent)} bought`].filter(Boolean).join(" · ")} side={<span className="text-xs text-muted-foreground">Payable</span>} />}
      />
      {editing && <VendorForm row={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={done} onDelete={(v) => { setEditing(null); setRemoving(v); }} />}
      {removing && (
        <ConfirmDelete title={`Delete ${removing.name}?`} action={async () => { await api(`vendors/${removing.id}`, "DELETE"); return "Vendor deleted"; }} onClose={() => setRemoving(null)} onDone={done}>
          This vendor has no bills or expenses, so nothing in the books changes.
        </ConfirmDelete>
      )}
    </div>
  );
}

function VendorForm({ row, onClose, onSaved, onDelete }: { row: Vendor | null; onClose: () => void; onSaved: (id: string) => void; onDelete?: (v: Vendor) => void }) {
  const [v, setV] = useState({ name: row?.name ?? "", phone: row?.phone ?? "", email: row?.email ?? "", gstin: row?.gstin ?? "", address: row?.address ?? "", notes: row?.notes ?? "", active: row?.active ?? true });
  const savedId = useRef("");
  const f = (k: "name" | "phone" | "email" | "gstin" | "address" | "notes", label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label}>
      <Input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} {...props} />
    </Field>
  );
  return (
    <FormModal
      title={row ? "Edit Vendor" : "New Vendor"}
      submit="Save Vendor"
      onClose={onClose}
      onSaved={() => onSaved(savedId.current)}
      footer={row && !row.used && onDelete && <button type="button" onClick={() => onDelete(row)} className={`${btn.plain} text-destructive`}><Trash2 className="h-4 w-4" /> Delete</button>}
      save={async () => {
        const d = await api<{ vendor: Vendor }>(row ? `vendors/${row.id}` : "vendors", row ? "PATCH" : "POST", v);
        savedId.current = d.vendor.id;
        return "Vendor saved";
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {f("name", "Vendor Name", { required: true, maxLength: 120 })}
        {f("phone", "Phone (Optional)", { type: "tel", maxLength: 20 })}
        {f("email", "Email (Optional)", { type: "email" })}
        {f("gstin", "GSTIN (Optional)", { maxLength: 15, className: "uppercase" })}
        {f("address", "Address (Optional)", { maxLength: 300 })}
        {f("notes", "Notes (Optional)", { maxLength: 500 })}
      </div>
      {row && (
        <label className="mt-4 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} className="h-4 w-4 accent-forest" /> In Use (Offered When Adding Bills And Expenses)
        </label>
      )}
    </FormModal>
  );
}
