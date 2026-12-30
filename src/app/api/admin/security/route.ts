import { adminRoute } from "@/lib/accounting/guard";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

/** GET /api/admin/security — sign-in alerts from the last 7 days, newest first. */
export const GET = adminRoute(async () => ({
  alerts: await prisma.auditLog.findMany({
    where: { action: { startsWith: "security." }, createdAt: { gt: new Date(Date.now() - 7 * 86_400_000) } },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { id: true, createdAt: true, summary: true },
  }),
}));
