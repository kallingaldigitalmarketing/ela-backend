import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, readBody } from "@/lib/accounting/guard";
import { assertUniqueVendor, vendorSchema } from "@/lib/accounting/vendors";

export const runtime = "nodejs";

export const PATCH = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const d = await readBody(req, vendorSchema);
  await assertUniqueVendor(d, params.id);
  const vendor = await prisma.vendor.update({ where: { id: params.id }, data: d });
  await audit({ actor, action: "accounting.vendor_updated", entityType: "vendor", entityId: vendor.id, summary: `Updated vendor ${vendor.name}`, req });
  return { vendor };
});

export const DELETE = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const v = await prisma.vendor.findUniqueOrThrow({ where: { id: params.id }, include: { _count: { select: { bills: true, expenses: true } } } });
  if (v._count.bills + v._count.expenses > 0) throw new AccountingError("This vendor has bills or expenses. Mark it inactive instead.", 409);
  await prisma.vendor.delete({ where: { id: v.id } });
  await audit({ actor, action: "accounting.vendor_deleted", entityType: "vendor", entityId: v.id, summary: `Deleted vendor ${v.name}`, req });
  return { ok: true };
});
