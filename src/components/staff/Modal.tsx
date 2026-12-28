"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

const WIDTH = { sm: "sm:max-w-md", md: "sm:max-w-xl", lg: "sm:max-w-4xl" };

/** A dialog: centred on larger screens, a bottom sheet on phones. Escape and the backdrop close it. */
export function Modal({ title, onClose, children, size = "md", busy = false }: { title: string; onClose: () => void; children: ReactNode; size?: keyof typeof WIDTH; busy?: boolean }) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = busy ? () => {} : onClose;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    const overflow = document.body.style.overflow;
    const onKey = (e: KeyboardEvent) => {
      // With one dialog over another, only the top one listens.
      if ([...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].at(-1) !== panel.current) return;
      if (e.key === "Escape") close.current();
      if (e.key !== "Tab" || !panel.current) return;
      const f = [...panel.current.querySelectorAll<HTMLElement>("button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled)")].filter((x) => x.offsetParent);
      if (!f.length) return;
      const edge = e.shiftKey ? f[0] : f[f.length - 1];
      if (document.activeElement === edge || document.activeElement === panel.current) {
        e.preventDefault();
        (e.shiftKey ? f[f.length - 1] : f[0]).focus();
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/45 sm:items-center sm:p-4 print:hidden" onMouseDown={(e) => e.target === e.currentTarget && close.current()}>
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-card shadow-elegant outline-none sm:rounded-2xl ${WIDTH[size]}`}>
        <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-3.5">
          <h2 className="font-serif text-2xl normal-case text-foreground">{title}</h2>
          <button onClick={() => close.current()} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
