"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

type Box = { x: number; y: number; w: number; h: number };
const useLayout = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** One option inside a PillGlider: `data-on` marks where the pill rests. */
export const pillItem = (on: boolean, size: "sm" | "md" = "md") =>
  `relative z-10 inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full transition-colors duration-300 ${size === "sm" ? "px-3 py-1 text-xs" : "px-4 py-1.5 text-sm"} ${on ? "text-primary-foreground" : "text-foreground/80 hover:text-foreground"}`;

/**
 * A row of options with a pill that glides to the chosen one. Children stay
 * ordinary buttons or links; the one with data-on="true" gets the pill. The
 * row scrolls sideways when it doesn't fit, and keeps the chosen one in view.
 */
export function PillGlider({ children, className = "", label, as: Tag = "div" }: { children: ReactNode; className?: string; label: string; as?: "div" | "nav" }) {
  const row = useRef<HTMLElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const last = useRef<Element | null>(null);

  const measure = useCallback(() => {
    const on = row.current?.querySelector<HTMLElement>('[data-on="true"]');
    if (!row.current || !on || !on.offsetWidth) {
      setBox(null);
      last.current = null;
      return;
    }
    const b = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
    setBox((p) => (p && p.x === b.x && p.y === b.y && p.w === b.w && p.h === b.h ? p : b));
    if (last.current !== on) {
      const first = last.current === null;
      last.current = on;
      const el = row.current;
      if (el.scrollWidth > el.clientWidth) el.scrollTo({ left: b.x - (el.clientWidth - b.w) / 2, behavior: first ? "auto" : "smooth" });
    }
  }, []);

  // Labels carry live counts, so the size is checked after every render.
  useLayout(measure);
  useEffect(() => {
    if (!row.current) return;
    const ro = new ResizeObserver(measure);
    ro.observe(row.current);
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <Tag ref={row as never} role={Tag === "div" ? "group" : undefined} aria-label={label} className={`relative max-w-full overflow-x-auto rounded-full p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}>
      {box && (
        <span
          aria-hidden
          className="absolute left-0 top-0 rounded-full bg-primary transition-[transform,width,height] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{ width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)` }}
        />
      )}
      {children}
    </Tag>
  );
}
