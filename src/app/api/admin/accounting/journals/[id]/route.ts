import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { adminRoute, assertOpen, rs } from "@/lib/accounting/guard";
import { dateKeyFromDb } from "@/lib/delivery";

export const runtime = "nodejs";

export const DELETE = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const j = await prisma.journalEntry.findUniqueOrThrow({ where: { id: params.id }, include: { lines: true } });
  await assertOpen(dateKeyFromDb(j.date));
  await prisma.journalEntry.delete({ where: { id: j.id } });
  await audit({ actor, action: "accounting.journal_deleted", entityType: "journal", entityId: j.id, summary: `Deleted ${j.kind === "TRANSFER" ? "transfer" : "journal"} ${j.number} (${rs(j.lines.reduce((n, l) => n + l.debit, 0))})`, metadata: { entry: j }, req });
  return { ok: true };
});
