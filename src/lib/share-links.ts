import crypto from "node:crypto";
import { siteUrl } from "./payments";
import type { PdfLayout } from "./doc-pdf";

/**
 * Secret links for sharing an order's invoice or delivery label, or a report,
 * with someone who isn't logged in (/s/…). The key is an HMAC of what the link
 * shows, so it can't be edited to open another order or report.
 */

const REPORT_LINK_DAYS = 7;

function sign(scope: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 16) throw new Error("JWT_SECRET is not set (min 16 chars) — share links can't be signed.");
  return crypto.createHmac("sha256", secret).update(`share:${scope}`).digest("base64url").slice(0, 32);
}

function valid(scope: string, k: unknown): boolean {
  if (typeof k !== "string" || k.length !== 32) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(sign(scope)), Buffer.from(k));
  } catch {
    return false;
  }
}

export type OrderDoc = "invoice" | "label";

export function orderDocLink(doc: OrderDoc, orderId: string): string {
  return `${siteUrl()}/s/${doc}/${orderId}?k=${sign(`${doc}:${orderId}`)}`;
}

export function validOrderDocKey(doc: OrderDoc, orderId: string, k: unknown): boolean {
  return valid(`${doc}:${orderId}`, k);
}

/** Reports show live business figures, so their links stop working after a week. */
export function reportLink(type: string, now = Date.now()): string {
  const e = Math.floor(now / 1000) + REPORT_LINK_DAYS * 86_400;
  return `${siteUrl()}/s/report/${type}?e=${e}&k=${sign(`report:${type}:${e}`)}`;
}

export function validReportKey(type: string, e: unknown, k: unknown): boolean {
  const expires = Number(e);
  if (!Number.isInteger(expires) || expires * 1000 < Date.now()) return false;
  return valid(`report:${type}:${expires}`, k);
}

type Share = { url: string; title: string; text: string; pdf: { name: string; layout: PdfLayout } };
const fileName = (s: string) => `${s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")}.pdf`;
const ref = (id: string) => `#${id.slice(-6).toUpperCase()}`;
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export const invoiceShare = (o: { id: string; invoiceNo: string | null; total: number }): Share => ({
  url: orderDocLink("invoice", o.id),
  title: "Ela & Co. invoice",
  text: `Ela & Co. invoice ${o.invoiceNo || ref(o.id)} — ${rupees(o.total)}`,
  pdf: { name: fileName(`Ela-invoice-${o.invoiceNo || o.id.slice(-6).toUpperCase()}`), layout: "a4" },
});

export const labelShare = (o: { id: string; customerName: string }): Share => ({
  url: orderDocLink("label", o.id),
  title: "Ela & Co. delivery label",
  text: `Delivery label for order ${ref(o.id)} (${o.customerName})`,
  pdf: { name: fileName(`Ela-label-${o.id.slice(-6).toUpperCase()}`), layout: "label" },
});

export const reportShare = (type: string, title: string): Share => ({
  url: reportLink(type),
  title: `Ela & Co. — ${title}`,
  text: `Ela & Co. — ${title} (link works for ${REPORT_LINK_DAYS} days)`,
  pdf: { name: fileName(`Ela-${title}`), layout: "a4-landscape" },
});
