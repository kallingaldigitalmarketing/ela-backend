import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, readBody } from "@/lib/accounting/guard";
import { accountSchema } from "@/lib/accounting/chart";

export const runtime = "nodejs";

/** PATCH — rename, recode or switch an account off. Its type never changes. */
export const PATCH = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const d = await readBody(req, accountSchema.omit({ isMoney: true }));
  const a = await prisma.account.findUniqueOrThrow({ where: { id: params.id } });
  if (a.key && !d.active) throw new AccountingError("The software posts to this account by itself, so it must stay on.", 409);
  const twin = await prisma.account.findFirst({ where: { id: { not: a.id }, OR: [{ code: d.code }, { name: { equals: d.name, mode: "insensitive" } }] } });
  if (twin) throw new AccountingError(`Account ${twin.code} "${twin.name}" already uses that ${twin.code === d.code ? "code" : "name"}.`, 409);
  const account = await prisma.account.update({ where: { id: a.id }, data: d });
  await audit({ actor, action: "accounting.account_updated", entityType: "account", entityId: a.id, summary: `Updated account ${account.code} ${account.name}`, metadata: { before: a }, req });
  return { account };
});

export const DELETE = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const a = await prisma.account.findUniqueOrThrow({ where: { id: params.id }, include: { _count: true } });
  if (a.key) throw new AccountingError("The software posts to this account by itself, so it can't be deleted.", 409);
  if (Object.values(a._count).some((n) => n > 0)) throw new AccountingError("This account has transactions. Switch it off instead.", 409);
  await prisma.account.delete({ where: { id: a.id } });
  await audit({ actor, action: "accounting.account_deleted", entityType: "account", entityId: a.id, summary: `Deleted account ${a.code} ${a.name}`, req });
  return { ok: true };
});
