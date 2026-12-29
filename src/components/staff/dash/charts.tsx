"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChartNoAxesColumn, Table2 } from "lucide-react";

/** Checked for colour-blind safety in this order; grey is always "the rest". */
export const HUES = ["#49782a", "#e08a1e", "#257de0", "#c2417c"];
export const REST = "#a3a097";

export type Fmt = (n: number) => string;
export const count: Fmt = (n) => n.toLocaleString("en-IN");

/** A titled card whose chart can be read as a table instead. */
export function ChartCard({ title, about, head, rows, className = "", children }: { title: string; about?: string; head: string[]; rows: (string | number)[][]; className?: string; children: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  const Icon = asTable ? ChartNoAxesColumn : Table2;
  return (
    <section className={`flex min-w-0 flex-col rounded-2xl border border-border bg-card p-4 sm:p-5 ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-sans text-base font-semibold text-foreground">{title}</h2>
          {about && <p className="mt-0.5 text-xs text-muted-foreground">{about}</p>}
        </div>
        <button onClick={() => setAsTable((v) => !v)} aria-label={asTable ? `Show ${title} As A Chart` : `Show ${title} As A Table`} title={asTable ? "Show Chart" : "Show Table"} className="-mr-1.5 -mt-1.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
          <Icon className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-4 flex flex-1 flex-col justify-center">
        {asTable ? (
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
                <tr>
                  {head.map((h, i) => (
                    <th key={h} className={`pb-2 font-medium ${i ? "text-right" : "text-left"}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {rows.map((r, i) => (
                  <tr key={i} className="border-t border-border">
                    {r.map((c, j) => (
                      <td key={j} className={`py-1.5 ${j ? "pl-3 text-right" : "text-left"}`}>
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

const Empty = ({ text }: { text: string }) => <p className="py-10 text-center text-sm text-muted-foreground">{text}</p>;

/** Parts of a whole: a ring with the total in the middle and every part named beside it. */
export function Donut({ data, format = count, total: totalLabel, empty = "Nothing here yet", colors }: { data: { label: string; value: number }[]; format?: Fmt; total: string; empty?: string; colors?: string[] }) {
  const [on, setOn] = useState<number | null>(null);
  const total = data.reduce((n, d) => n + d.value, 0);
  if (!total) return <Empty text={empty} />;
  const color = (i: number) => colors?.[i] ?? (data[i].label === "Other" ? REST : (HUES[i] ?? REST));
  const R = 42;
  const C = 2 * Math.PI * R;
  const shown = data.filter((d) => d.value > 0).length;
  const gap = shown > 1 ? 1.6 : 0;
  let at = 0;
  const pct = (v: number) => {
    const p = (v / total) * 100;
    return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
  };
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
      <div className="relative h-40 w-40 shrink-0">
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden>
          {data.map((d, i) => {
            const len = (d.value / total) * C;
            const start = at;
            at += len;
            if (!d.value) return null;
            return (
              <circle
                key={d.label}
                cx="50"
                cy="50"
                r={R}
                fill="none"
                stroke={color(i)}
                strokeWidth={on === i ? 15 : 12.5}
                strokeDasharray={`${Math.max(len - gap, 0.6)} ${C}`}
                strokeDashoffset={-start}
                opacity={on === null || on === i ? 1 : 0.35}
                className="transition-[stroke-width,opacity] duration-200"
                onPointerEnter={() => setOn(i)}
                onPointerLeave={() => setOn(null)}
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 grid place-content-center px-7 text-center">
          <div className="text-lg font-semibold leading-tight text-foreground">{format(on === null ? total : data[on].value)}</div>
          <div className="text-[11px] leading-tight text-muted-foreground">{on === null ? totalLabel : data[on].label}</div>
        </div>
      </div>
      <ul className="min-w-44 flex-1 space-y-0.5 text-sm">
        {data.map((d, i) => (
          <li key={d.label} onPointerEnter={() => setOn(i)} onPointerLeave={() => setOn(null)} className={`flex items-center gap-2 rounded-md px-1.5 py-1 ${on === i ? "bg-muted" : ""}`}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: color(i) }} />
            <span className="min-w-0 flex-1 truncate text-foreground/85">{d.label}</span>
            <span className="font-medium tabular-nums text-foreground">{format(d.value)}</span>
            <span className="w-9 text-right text-xs tabular-nums text-muted-foreground">{pct(d.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Ranked amounts, longest first. */
export function RankedBars({ data, format = count, empty }: { data: { label: string; value: number }[]; format?: Fmt; empty: string }) {
  if (!data.length) return <Empty text={empty} />;
  const max = Math.max(...data.map((d) => d.value));
  return (
    <ul className="space-y-2.5">
      {data.map((d) => (
        <li key={d.label}>
          <div className="flex justify-between gap-3 text-sm">
            <span className="truncate text-foreground/85">{d.label}</span>
            <span className="font-medium tabular-nums text-foreground">{format(d.value)}</span>
          </div>
          <div className="mt-1 h-2.5">
            <div className="h-full rounded-r" style={{ width: `${Math.max((d.value / max) * 100, 1)}%`, background: HUES[0] }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** 0, then up to four round steps past the highest value. */
function ticks(max: number): number[] {
  const rough = Math.max(max, 4) / 4;
  const p = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= rough && Number.isInteger(s)) ?? 10 * p);
  return Array.from({ length: Math.ceil(Math.max(max, 1) / step) + 1 }, (_, i) => i * step);
}
const compact = (n: number) => (n >= 1e7 ? `${+(n / 1e7).toFixed(1)}Cr` : n >= 1e5 ? `${+(n / 1e5).toFixed(1)}L` : n >= 1e4 ? `${+(n / 1e3).toFixed(1)}K` : count(n));

export type Series = { name: string; values: number[]; color: string };

/** Values over time as columns or lines, with a readout for the point under the finger, pointer or arrow keys. */
export function TimeChart({ points, series, kind, format = count, axis = compact, label, extra, empty = "Nothing here yet", height = 220 }: { points: { label: string; full: string }[]; series: Series[]; kind: "bars" | "line"; format?: Fmt; axis?: Fmt; label: string; extra?: (i: number) => string; empty?: string; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [on, setOn] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  if (!series.some((s) => s.values.some((v) => v !== 0))) return <Empty text={empty} />;
  const max = Math.max(...series.flatMap((s) => s.values));
  const ys = ticks(max);
  const top = ys[ys.length - 1];
  const left = Math.max(...ys.map((t) => axis(t).length)) * 6.6 + 10;
  const [padTop, padBottom] = [8, 24];
  const plotW = Math.max(w - left - 4, 1);
  const plotH = height - padTop - padBottom;
  const slot = plotW / points.length;
  const x = (i: number) => left + slot * (i + 0.5);
  const y = (v: number) => padTop + plotH * (1 - Math.max(v, 0) / top);
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(plotW / 54))));
  const barW = Math.min(24, Math.max(2, (slot * 0.72 - 2 * (series.length - 1)) / series.length));
  const pick = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    setOn(Math.min(points.length - 1, Math.max(0, Math.floor((clientX - r.left - left) / slot))));
  };
  const bar = (cx: number, v: number) => {
    const h = plotH + padTop - y(v);
    const r = Math.min(4, h, barW / 2);
    const [a, b, t, base] = [cx - barW / 2, cx + barW / 2, y(v), padTop + plotH];
    return `M${a},${base}V${t + r}Q${a},${t} ${a + r},${t}H${b - r}Q${b},${t} ${b},${t + r}V${base}Z`;
  };

  return (
    <div>
      {series.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {series.map((s) => (
            <span key={s.name} className="inline-flex items-center gap-1.5">
              <span className={kind === "line" ? "h-0.5 w-3.5 rounded" : "h-2.5 w-2.5 rounded-[3px]"} style={{ background: s.color }} /> {s.name}
            </span>
          ))}
        </div>
      )}
      <div
        ref={box}
        tabIndex={0}
        role="img"
        aria-label={`${label}. Use the arrow keys to read each point.`}
        className="relative touch-pan-y rounded-lg outline-offset-4"
        style={{ height }}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerDown={(e) => pick(e.clientX)}
        onPointerLeave={(e) => e.pointerType === "mouse" && setOn(null)}
        onBlur={() => setOn(null)}
        onKeyDown={(e) => {
          const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!d) return;
          e.preventDefault();
          setOn((i) => Math.min(points.length - 1, Math.max(0, i === null ? (d > 0 ? 0 : points.length - 1) : i + d)));
        }}
      >
        {w > 0 && (
          <svg width={w} height={height} aria-hidden className="absolute inset-0 text-[11px]">
            {ys.map((t) => (
              <g key={t}>
                <line x1={left} x2={w} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
                <text x={left - 8} y={y(t) + 4} textAnchor="end" fill="var(--muted-foreground)" className="tabular-nums">
                  {axis(t)}
                </text>
              </g>
            ))}
            {points.map((p, i) =>
              i % every === 0 ? (
                <text key={i} x={x(i)} y={height - 6} textAnchor="middle" fill="var(--muted-foreground)">
                  {p.label}
                </text>
              ) : null,
            )}
            {on !== null && kind === "line" && <line x1={x(on)} x2={x(on)} y1={padTop} y2={padTop + plotH} stroke="var(--muted-foreground)" strokeWidth={1} />}
            {series.map((s, k) =>
              kind === "bars" ? (
                s.values.map((v, i) => (v > 0 ? <path key={`${s.name}${i}`} d={bar(x(i) + (k - (series.length - 1) / 2) * (barW + 2), v)} fill={s.color} opacity={on === null || on === i ? 1 : 0.45} /> : null))
              ) : (
                <g key={s.name}>
                  <path d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join("")} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  {on !== null && <circle cx={x(on)} cy={y(s.values[on])} r={4.5} fill={s.color} stroke="var(--card)" strokeWidth={2} />}
                </g>
              ),
            )}
          </svg>
        )}
        {on !== null && w > 0 && (
          <div className="pointer-events-none absolute top-0 z-10 w-max max-w-[85%] rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-elegant" style={x(on) > w / 2 ? { right: w - x(on) + 12 } : { left: x(on) + 12 }}>
            <div className="text-muted-foreground">{points[on].full}</div>
            {series.map((s) => (
              <div key={s.name} className="mt-1 flex items-center gap-2">
                <span className="h-0.5 w-3 rounded" style={{ background: s.color }} />
                <span className="font-semibold tabular-nums text-foreground">{format(s.values[on])}</span>
                <span className="text-muted-foreground">{s.name}</span>
              </div>
            ))}
            {extra && <div className="mt-1 text-muted-foreground">{extra(on)}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
