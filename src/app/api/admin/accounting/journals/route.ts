import { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, assertAccount, assertNotFuture, assertOpen, day, moneyOrZero, nextNumber, readBody, rs, text } from "@/lib/accounting/guard";
import { dateKeyFromDb, toDbDate } from "@/lib/delivery";

export const runtime = "nodejs";

export const GET = adminRoute(async () => {
  const rows = await prisma.journalEntry.findMany({ include: { lines: { include: { account: { select: { name: true, code: true } } } } }, orderBy: [{ date: "desc" }, { createdAt: "desc" }], take: 500 });
  return { rows: rows.map((j) => ({ ...j, date: dateKeyFromDb(j.date), total: j.lines.reduce((n, l) => n + l.debit, 0) })) };
});

const schema = z.object({
  date: day,
  reference: text(80),
  notes: z.string().trim().min(1, "Say what this entry is for.").max(500),
  lines: z
    .array(z.object({ accountId: z.string().min(1, "Choose an account on every line."), description: text(200), debit: moneyOrZero.default(0), credit: moneyOrZero.default(0) }))
    .min(2, "A journal needs at least two lines.")
    .max(50),
});

/** POST — a manual journal. Debits must equal credits. */
export const POST = adminRoute(async ({ req, actor }) => {
  const d = await readBody(req, schema);
  assertNotFuture(d.date);
  await assertOpen(d.date);
  if (d.lines.some((l) => l.debit > 0 === l.credit > 0)) throw new AccountingError("Each line needs either a debit or a credit.");
  const debit = d.lines.reduce((n, l) => n + l.debit, 0);
  const credit = d.lines.reduce((n, l) => n + l.credit, 0);
  if (debit !== credit) throw new AccountingError(`Debits (${rs(debit)}) and credits (${rs(credit)}) must be equal.`);
  for (const id of new Set(d.lines.map((l) => l.accountId))) {
    const a = await assertAccount(id, "any");
    // These two always equal the open invoices and bills, so a journal can't touch them.
    if (a.key === "receivable" || a.key === "payable") throw new AccountingError(`"${a.name}" follows your invoices and bills, so it can't be used in a journal.`);
  }
  const entry = await prisma.$transaction(async (tx) => tx.journalEntry.create({ data: { number: await nextNumber(tx, "journal", "JV"), date: toDbDate(d.date), reference: d.reference, notes: d.notes, createdBy: actor.label, lines: { create: d.lines } } }));
  await audit({ actor, action: "accounting.journal_created", entityType: "journal", entityId: entry.id, summary: `Journal ${entry.number} for ${rs(debit)}: ${d.notes}`, req });
  return { entry };
}, 201);
