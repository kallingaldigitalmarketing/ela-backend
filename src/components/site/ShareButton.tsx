"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import { WhatsAppGlyph } from "./WhatsAppGlyph";

/**
 * Share a page's secret link: WhatsApp, copy, or the phone's own share sheet.
 * Hidden when printing.
 */
export function ShareButton({ url, title, text }: { url: string; title: string; text: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [native, setNative] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => setNative(typeof navigator !== "undefined" && typeof navigator.share === "function"), []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("Copy this link:", url);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function shareNative() {
    try {
      await navigator.share({ title, text, url });
      setOpen(false);
    } catch {
      /* cancelled */
    }
  }

  const item = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted";
  return (
    <div ref={box} className="relative print:hidden" data-share-url={url}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-2 rounded-full border border-border bg-white px-5 py-2.5 text-sm font-medium text-foreground hover:bg-muted"
      >
        <Share2 className="h-4 w-4" /> Share
      </button>
      {open && (
        // On phones the buttons wrap to the left edge, so the menu opens rightwards there.
        <div className="absolute left-0 z-20 mt-2 w-56 rounded-xl border border-border bg-white p-1.5 shadow-elegant sm:left-auto sm:right-0">
          <a href={`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`} target="_blank" rel="noreferrer" className={item} onClick={() => setOpen(false)}>
            <WhatsAppGlyph className="h-4 w-4 text-[#25D366]" /> WhatsApp
          </a>
          <button type="button" onClick={copy} className={item}>
            {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />} {copied ? "Link copied" : "Copy link"}
          </button>
          {native && (
            <button type="button" onClick={shareNative} className={item}>
              <Share2 className="h-4 w-4" /> More options…
            </button>
          )}
          <p className="px-3 pb-1.5 pt-1 text-[11px] leading-snug text-muted-foreground">Anyone with this link can view it without logging in.</p>
        </div>
      )}
    </div>
  );
}
