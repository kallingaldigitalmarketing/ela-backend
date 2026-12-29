import { z } from "zod";
import { audit } from "@/lib/audit";
import { adminRoute, readBody, text } from "@/lib/accounting/guard";
import { crmList, customerFor, phoneKey } from "@/lib/crm";

export const runtime = "nodejs";

/** GET /api/admin/crm — every customer card, one per phone number. ?q= name or phone */
export const GET = adminRoute(async ({ query }) => ({ customers: await crmList(query.get("q") ?? "") }));

/** POST — add a customer by hand. A number that is already here opens its existing card. */
export const POST = adminRoute(async ({ req, actor }) => {
  const d = await readBody(req, z.object({ phone: z.string().trim().min(1, "Enter the phone number.").max(25), name: text(80) }));
  const { customer, created } = await customerFor(d.phone, d.name);
  if (created) await audit({ actor, action: "customer.created", entityType: "customer", entityId: customer.id, summary: `Added ${customer.name || customer.phone} to the CRM`, req });
  return { customer: { id: customer.id, phone: phoneKey(customer.phone) }, created };
});
