"use client";

import { useState } from "react";
import { Loader2, Paperclip, X } from "lucide-react";
import { btn } from "./ui";

/** One photo or PDF of a receipt or bill. */
export function Attach({ url, onChange }: { url: string | null; onChange: (url: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("kind", "receipt");
      fd.append("file", file);
      const res = await fetch("/api/uploads", { method: "POST", body: fd });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Upload failed");
      onChange(d.files[0].url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <div className="mb-1 text-sm text-muted-foreground">Receipt (Optional)</div>
      {url ? (
        <span className="inline-flex items-center gap-2 text-sm">
          <a href={url} target="_blank" rel="noreferrer" className="font-medium text-forest hover:underline">
            View Attachment
          </a>
          <button type="button" onClick={() => onChange(null)} className={btn.icon} aria-label="Remove Attachment">
            <X className="h-4 w-4" />
          </button>
        </span>
      ) : (
        <label className={`${btn.plain} w-full cursor-pointer border-dashed`}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />} {busy ? "Uploading…" : "Attach Photo Or PDF"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              if (e.target.files?.[0]) void upload(e.target.files[0]);
              e.target.value = "";
            }}
          />
        </label>
      )}
      {error && <p className="mt-1 text-sm text-destructive">{error}</p>}
    </div>
  );
}
