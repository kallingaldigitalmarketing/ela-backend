import { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, assertAccount, assertNotFuture, assertOpen, day, money, moneyOrZero, nextNumber, readBody, rs, text } from "@/lib/accounting/guard";
import { keyLookup, loadAccounts } from "@/lib/accounting/books";
import { toDbDate } from "@/lib/delivery";

export const runtime = "nodejs";

const schema = z.object({
  fromId: z.string().min(1, "Choose the account it left."),
  toId: z.string().min(1, "Choose the account it went to."),
  /** What left the first account. */
  amount: money,
  /** Kept by the bank or gateway on the way. */
  fee: moneyOrZero.default(0),
  date: day,
  reference: text(80),
  notes: text(300),
});

/** POST — moves money between own accounts (e.g. a gateway payout to the bank, less its fee). */
export const POST = adminRoute(async ({ req, actor }) => {
  const d = await readBody(req, schema);
  if (d.fromId === d.toId) throw new AccountingError("Choose two different accounts.");
  if (d.fee >= d.amount) throw new AccountingError("The fee must be less than the amount.");
  assertNotFuture(d.date);
  await assertOpen(d.date);
  const from = await assertAccount(d.fromId, "money");
  const to = await assertAccount(d.toId, "money");
  const fees = keyLookup(await loadAccounts())("bank_fees");
  const entry = await prisma.$transaction(async (tx) =>
    tx.journalEntry.create({
      data: {
        number: await nextNumber(tx, "transfer", "TR"),
        kind: "TRANSFER",
        date: toDbDate(d.date),
        reference: d.reference,
        notes: d.notes ?? `${from.name} to ${to.name}`,
        createdBy: actor.label,
        lines: { create: [{ accountId: d.toId, debit: d.amount - d.fee }, ...(d.fee ? [{ accountId: fees, debit: d.fee }] : []), { accountId: d.fromId, credit: d.amount }] },
      },
    }),
  );
  await audit({ actor, action: "accounting.transfer_created", entityType: "journal", entityId: entry.id, summary: `${entry.number}: ${rs(d.amount)} moved from ${from.name} to ${to.name}${d.fee ? ` (fee ${rs(d.fee)})` : ""}`, req });
  return { entry };
}, 201);
