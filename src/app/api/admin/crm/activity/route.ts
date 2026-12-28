import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, readBody, text } from "@/lib/accounting/guard";
import { activityData, activitySchema, DUPLICATE_CALL } from "@/lib/crm-activity";
import { customerFor, phoneKey } from "@/lib/crm";

export const runtime = "nodejs";

/** POST /api/admin/crm/activity — log a call or note on the card of this number. */
export const POST = adminRoute(async ({ req, actor }) => {
  const d = await readBody(req, activitySchema.extend({ phone: z.string().trim().min(1, "Enter the phone number.").max(25), name: text(80) }));
  const data = activityData(d);
  const { customer } = await customerFor(d.phone, d.name);
  try {
    const activity = await prisma.customerActivity.create({ data: { at: new Date(), ...data, customerId: customer.id, createdBy: actor.label ?? null } });
    await audit({ actor, action: d.kind === "CALL" ? "customer.call_logged" : "customer.note_added", entityType: "customer", entityId: customer.id, summary: `${d.kind === "CALL" ? "Logged a call with" : "Added a note on"} ${customer.name || customer.phone}`, req });
    return { activity, phone: phoneKey(customer.phone) };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new AccountingError(DUPLICATE_CALL, 409);
    throw e;
  }
}, 201);
