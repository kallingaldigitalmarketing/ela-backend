import "server-only";
import { z } from "zod";
import { prisma } from "../db";
import { AccountingError, text } from "./guard";

export const vendorSchema = z.object({
  name: z.string().trim().min(1, "Enter the vendor's name.").max(120),
  phone: text(20),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email address.")]).nullish().transform((s) => s || null),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .nullish()
    .transform((s) => s || null)
    .refine((s) => !s || /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(s), "A GSTIN has 15 characters, like 32ABCDE1234F1Z5."),
  address: text(300),
  notes: text(500),
  active: z.boolean().default(true),
});

/** The same vendor must not be entered twice: checked on name, phone and GSTIN. */
export async function assertUniqueVendor(v: { name: string; phone: string | null; gstin: string | null }, exceptId?: string) {
  const digits = (p: string | null) => (p ?? "").replace(/\D/g, "").slice(-10);
  const all = await prisma.vendor.findMany({ where: exceptId ? { id: { not: exceptId } } : {}, select: { name: true, phone: true, gstin: true } });
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const same = all.find((x) => norm(x.name) === norm(v.name) || (digits(v.phone).length === 10 && digits(x.phone) === digits(v.phone)) || (v.gstin && x.gstin === v.gstin));
  if (same) throw new AccountingError(`This vendor is already saved as "${same.name}".`, 409);
}
