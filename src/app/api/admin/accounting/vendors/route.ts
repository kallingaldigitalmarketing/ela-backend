import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { adminRoute, readBody } from "@/lib/accounting/guard";
import { assertUniqueVendor, vendorSchema } from "@/lib/accounting/vendors";
import { loadBills, loadExpenses } from "@/lib/accounting/books";
import { billState } from "@/lib/accounting/ledger";
import { istDateKey } from "@/lib/delivery";

export const runtime = "nodejs";

export const GET = adminRoute(async () => {
  const [vendors, bills, expenses] = await Promise.all([prisma.vendor.findMany({ orderBy: { name: "asc" } }), loadBills(), loadExpenses({ vendorId: { not: null } })]);
  const today = istDateKey();
  return {
    vendors: vendors.map((v) => {
      const mine = bills.filter((b) => b.vendorId === v.id);
      const spent = expenses.filter((e) => e.vendorId === v.id);
      return { ...v, payable: mine.reduce((n, b) => n + billState(b, today).balance, 0), spent: mine.reduce((n, b) => n + b.total, 0) + spent.reduce((n, e) => n + e.amount, 0), used: mine.length + spent.length > 0 };
    }),
  };
});

export const POST = adminRoute(async ({ req, actor }) => {
  const d = await readBody(req, vendorSchema);
  await assertUniqueVendor(d);
  const vendor = await prisma.vendor.create({ data: d });
  await audit({ actor, action: "accounting.vendor_created", entityType: "vendor", entityId: vendor.id, summary: `Added vendor ${vendor.name}`, req });
  return { vendor };
}, 201);
