import "server-only";
import { z } from "zod";
import { prisma } from "../db";
import { AccountingError, assertAccount, assertNotFuture, day, money, moneyOrZero, receiptUrl, text } from "./guard";
import { toDbDate } from "../delivery";
import { loadSettings } from "./books";

export const expenseSchema = z.object({
  date: day,
  accountId: z.string().min(1, "Choose what the money was spent on."),
  paidFromId: z.string().min(1, "Choose where it was paid from."),
  vendorId: z.string().nullish().transform((s) => s || null),
  amount: money,
  taxAmount: moneyOrZero.default(0),
  reference: text(80),
  notes: text(500),
  receiptUrl,
});

export async function expenseData(d: z.infer<typeof expenseSchema>) {
  assertNotFuture(d.date);
  if (d.taxAmount >= d.amount) throw new AccountingError("The GST must be less than the amount paid.");
  await assertAccount(d.accountId, "cost");
  await assertAccount(d.paidFromId, "money");
  const { claimInputTax } = await loadSettings();
  return { ...d, date: toDbDate(d.date), taxClaimed: claimInputTax && d.taxAmount > 0 };
}

export const billSchema = z.object({
  vendorId: z.string().min(1, "Choose a vendor."),
  billNo: z.string().trim().min(1, "Enter the bill number.").max(60),
  date: day,
  dueDate: day,
  lines: z.array(z.object({ accountId: z.string().min(1, "Choose an account for each line."), description: z.string().trim().max(200).default(""), amount: money })).min(1, "Add at least one line.").max(50),
  taxAmount: moneyOrZero.default(0),
  notes: text(500),
  receiptUrl,
});

export async function billData(d: z.infer<typeof billSchema>, exceptId?: string) {
  assertNotFuture(d.date);
  if (d.dueDate < d.date) throw new AccountingError("The due date can't be before the bill date.");
  for (const id of new Set(d.lines.map((l) => l.accountId))) await assertAccount(id, "cost");
  const twin = await prisma.bill.findFirst({ where: { vendorId: d.vendorId, billNo: { equals: d.billNo, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
  if (twin) throw new AccountingError(`Bill ${twin.billNo} from this vendor is already entered.`, 409);
  const total = d.lines.reduce((n, l) => n + l.amount, 0) + d.taxAmount;
  if (total > 1_000_000_000) throw new AccountingError("A bill can be up to ₹1 crore.");
  const { claimInputTax } = await loadSettings();
  const { lines, ...rest } = d;
  return { lines, bill: { ...rest, date: toDbDate(d.date), dueDate: toDbDate(d.dueDate), total, taxClaimed: claimInputTax && d.taxAmount > 0 } };
}
