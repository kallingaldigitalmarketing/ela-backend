import { z } from "zod";
import { prisma, table } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, assertAccount, assertNotFuture, assertOpen, day, money, readBody, rs, text } from "@/lib/accounting/guard";
import { dateKeyFromDb, toDbDate } from "@/lib/delivery";

export const runtime = "nodejs";

const schema = z.object({ amount: money, date: day, accountId: z.string().min(1, "Choose where it was paid from."), reference: text(80) });

/** POST — pays a bill, in full or in part. */
export const POST = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const d = await readBody(req, schema);
  assertNotFuture(d.date);
  await assertOpen(d.date);
  await assertAccount(d.accountId, "money");
  const bill = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM ${table("Bill")} WHERE "id" = ${params.id} FOR UPDATE`;
    const b = await tx.bill.findUniqueOrThrow({ where: { id: params.id }, include: { payments: true, vendor: true } });
    const left = b.total - b.payments.reduce((n, p) => n + p.amount, 0);
    if (d.amount > left) throw new AccountingError(left > 0 ? `Only ${rs(left)} is still owed on this bill.` : "This bill is already paid.", 409);
    if (d.date < dateKeyFromDb(b.date)) throw new AccountingError("The payment can't be dated before the bill.");
    await tx.billPayment.create({ data: { billId: b.id, amount: d.amount, date: toDbDate(d.date), accountId: d.accountId, reference: d.reference, createdBy: actor.label } });
    return b;
  });
  await audit({ actor, action: "accounting.bill_paid", entityType: "bill", entityId: bill.id, summary: `Paid ${rs(d.amount)} to ${bill.vendor.name} for bill ${bill.billNo}`, req });
  return { ok: true };
}, 201);
