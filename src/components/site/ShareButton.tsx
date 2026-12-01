"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, FileText, Loader2, Share2 } from "lucide-react";
import { WhatsAppGlyph } from "./WhatsAppGlyph";
import { canSharePdf, documentPdf, type PdfLayout } from "@/lib/doc-pdf";

export type SharePdf = { name: string; layout: PdfLayout };

/**
 * Share a page: as a PDF file (to a printer app such as Label Expert, or any
 * app), or its secret link by WhatsApp, copy or the phone's share sheet.
 * Hidden when printing.
 */
export function ShareButton({ url, title, text, pdf }: { url: string; title: string; text: string; pdf?: SharePdf }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [native, setNative] = useState(false);
  const [pdfState, setPdfState] = useState<"idle" | "preparing" | "ready" | "error">("idle");
  const pdfFile = useRef<File | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => setNative(typeof navigator !== "undefined" && typeof navigator.share === "function"), []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  // Made when the menu opens: phones only share a file straight after a tap,
  // so it must be ready by the time "PDF for printing" is tapped.
  function preparePdf() {
    if (!pdf || pdfState === "preparing" || pdfState === "ready") return;
    const el = document.querySelector<HTMLElement>("[data-doc]");
    if (!el) return setPdfState("error");
    setPdfState("preparing");
    documentPdf(el, pdf.layout, pdf.name)
      .then((f) => {
        pdfFile.current = f;
        setPdfState("ready");
      })
      .catch((e) => {
        // eslint-disable-next-line no-console
        console.error("[share] PDF failed:", e);
        setPdfState("error");
      });
  }

  function sharePdf() {
    const file = pdfFile.current;
    if (!file) return;
    if (canSharePdf()) {
      // No await before this call: the tap must still count as the user's.
      navigator.share({ files: [file], title }).then(() => setOpen(false), () => {});
      return;
    }
    // Can't hand files to other apps here: open the PDF to print or save it.
    window.open(URL.createObjectURL(file), "_blank");
    setOpen(false);
  }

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

  const item = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-60 disabled:hover:bg-transparent";
  return (
    <div ref={box} className="relative print:hidden" data-share-url={url} data-pdf-state={pdf ? pdfState : undefined}>
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          preparePdf();
        }}
        className="inline-flex items-center gap-2 rounded-full border border-border bg-white px-5 py-2.5 text-sm font-medium text-foreground hover:bg-muted"
      >
        <Share2 className="h-4 w-4" /> Share
      </button>
      {open && (
        // On phones the buttons wrap to the left edge, so the menu opens rightwards there.
        <div className="absolute left-0 z-20 mt-2 w-60 rounded-xl border border-border bg-white p-1.5 shadow-elegant sm:left-auto sm:right-0">
          {pdf && (
            <>
              <button type="button" onClick={sharePdf} disabled={pdfState !== "ready"} className={item} data-share-pdf>
                {pdfState === "preparing" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4 text-primary" />}
                <span>
                  {pdfState === "preparing" ? "Preparing PDF…" : pdfState === "error" ? "PDF unavailable — use Print" : "PDF for printing"}
                  <span className="block text-[11px] leading-tight text-muted-foreground">Open in Label Expert or any app</span>
                </span>
              </button>
              <div className="my-1 h-px bg-border" />
            </>
          )}
          <a href={`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`} target="_blank" rel="noreferrer" className={item} onClick={() => setOpen(false)}>
            <WhatsAppGlyph className="h-4 w-4 text-[#25D366]" /> WhatsApp link
          </a>
          <button type="button" onClick={copy} className={item}>
            {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />} {copied ? "Link copied" : "Copy link"}
          </button>
          {native && (
            <button type="button" onClick={shareNative} className={item}>
              <Share2 className="h-4 w-4" /> Share link…
            </button>
          )}
          <p className="px-3 pb-1.5 pt-1 text-[11px] leading-snug text-muted-foreground">Anyone with the link can view it without logging in.</p>
        </div>
      )}
    </div>
  );
}
