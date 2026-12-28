import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, readBody } from "@/lib/accounting/guard";
import { activityData, activitySchema, DUPLICATE_CALL } from "@/lib/crm-activity";

export const runtime = "nodejs";

/** PATCH — change a call or note, or tick its follow-up ({ followUpDone }). */
export const PATCH = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const d = await readBody(req, z.union([z.object({ followUpDone: z.boolean() }).strict(), activitySchema]));
  const old = await prisma.customerActivity.findUniqueOrThrow({ where: { id: params.id }, include: { customer: true } });
  if (!("followUpDone" in d) && d.kind !== old.kind) throw new AccountingError("A call can't be turned into a note.");
  try {
    let data: Prisma.CustomerActivityUpdateInput;
    if ("followUpDone" in d) data = { followUpDoneAt: d.followUpDone ? new Date() : null };
    else {
      const next = activityData(d);
      // A new follow-up date starts a new reminder.
      data = { ...next, ...(+(next.followUpOn ?? 0) !== +(old.followUpOn ?? 0) ? { followUpDoneAt: null } : {}) };
    }
    const activity = await prisma.customerActivity.update({ where: { id: old.id }, data });
    await audit({ actor, action: "customer.activity_updated", entityType: "customer", entityId: old.customerId, summary: `Updated a ${old.kind.toLowerCase()} on ${old.customer.name || old.customer.phone}`, metadata: { before: { body: old.body, at: old.at, outcome: old.outcome } }, req });
    return { activity };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new AccountingError(DUPLICATE_CALL, 409);
    throw e;
  }
});

export const DELETE = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const a = await prisma.customerActivity.delete({ where: { id: params.id }, include: { customer: true } });
  await audit({ actor, action: "customer.activity_deleted", entityType: "customer", entityId: a.customerId, summary: `Deleted a ${a.kind.toLowerCase()} on ${a.customer.name || a.customer.phone}`, metadata: { ...a, customer: undefined }, req });
  return { ok: true };
});
