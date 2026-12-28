import { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, day, readBody, text } from "@/lib/accounting/guard";
import { loadSettings } from "@/lib/accounting/books";
import { istDateKey, toDbDate } from "@/lib/delivery";

export const runtime = "nodejs";

export const GET = adminRoute(async () => ({ settings: await loadSettings() }));

const schema = z.object({
  gstRegistered: z.boolean(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .nullish()
    .transform((s) => s || null)
    .refine((s) => !s || /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(s), "A GSTIN has 15 characters, like 32ABCDE1234F1Z5."),
  legalName: text(120),
  gstRate: z.number().min(0).max(28, "The GST rate can be up to 28%."),
  gstFrom: day.nullish(),
  claimInputTax: z.boolean(),
  lockDate: day.nullish(),
});

export const PUT = adminRoute(async ({ req, actor }) => {
  const d = await readBody(req, schema);
  if (d.gstRegistered && (!d.gstin || !d.gstFrom)) throw new AccountingError("Enter the GSTIN and the date GST starts from.");
  if (d.lockDate && d.lockDate > istDateKey()) throw new AccountingError("The lock date can't be in the future.");
  const before = await loadSettings();
  // Changing GST rewrites the tax inside past invoices — never inside a locked period.
  const gstChanged = before.gst.registered !== d.gstRegistered || (d.gstRegistered && (before.gst.rate !== d.gstRate || before.gst.from !== d.gstFrom));
  const earliest = [before.gst.registered ? before.gst.from : null, d.gstRegistered ? d.gstFrom : null].filter((x): x is string => !!x).sort()[0];
  if (gstChanged && before.lockDate && earliest && earliest <= before.lockDate) throw new AccountingError("That GST change would alter invoices in a locked period. Start it after the lock date, or move the lock date first.", 409);
  const data = { ...d, gstFrom: d.gstFrom ? toDbDate(d.gstFrom) : null, lockDate: d.lockDate ? toDbDate(d.lockDate) : null };
  await prisma.accountingSetting.upsert({ where: { id: 1 }, update: data, create: { id: 1, ...data } });
  await audit({ actor, action: "accounting.settings_updated", entityType: "accountingSetting", summary: "Updated accounting settings", metadata: { before, after: d }, req });
  return { settings: await loadSettings() };
});
