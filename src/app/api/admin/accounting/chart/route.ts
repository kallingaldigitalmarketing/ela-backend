import { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, readBody } from "@/lib/accounting/guard";
import { accountSchema } from "@/lib/accounting/chart";
import { loadBooks } from "@/lib/accounting/books";
import { balanceOf, totals } from "@/lib/accounting/ledger";

export const runtime = "nodejs";

/** GET — the chart of accounts with balances (?plain=1: just the list, for pickers). */
export const GET = adminRoute(async ({ query }) => {
  if (query.get("plain") === "1") return { accounts: await prisma.account.findMany({ where: { active: true }, orderBy: { code: "asc" } }) };
  const b = await loadBooks();
  const t = totals(b.entries, null, null);
  return { accounts: b.accounts.map((a) => ({ ...a, balance: balanceOf(t, a), used: t.has(a.id) })) };
});

export const POST = adminRoute(async ({ req, actor }) => {
  const d = await readBody(req, accountSchema.extend({ type: z.enum(["ASSET", "LIABILITY", "EQUITY", "INCOME", "COGS", "EXPENSE"]) }));
  if (d.isMoney && d.type !== "ASSET") throw new AccountingError("Only an asset can be a cash or bank account.");
  const twin = await prisma.account.findFirst({ where: { OR: [{ code: d.code }, { name: { equals: d.name, mode: "insensitive" } }] } });
  if (twin) throw new AccountingError(`Account ${twin.code} "${twin.name}" already uses that ${twin.code === d.code ? "code" : "name"}.`, 409);
  const account = await prisma.account.create({ data: d });
  await audit({ actor, action: "accounting.account_created", entityType: "account", entityId: account.id, summary: `Added account ${account.code} ${account.name}`, req });
  return { account };
}, 201);
