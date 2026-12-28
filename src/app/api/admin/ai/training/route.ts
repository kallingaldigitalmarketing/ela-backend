import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { adminRoute, readBody } from "@/lib/accounting/guard";
import { checkTraining, TRAINING_LIMIT, trainingSchema } from "@/lib/ai/training";
import { resolveProvider } from "@/lib/ai/config";

export const runtime = "nodejs";

/** GET /api/admin/ai/training — what the assistant has been taught. */
export const GET = adminRoute(async () => {
  const [entries, ai] = await Promise.all([prisma.aiTraining.findMany({ orderBy: { createdAt: "desc" } }), resolveProvider()]);
  const used = entries.filter((e) => e.active).reduce((n, e) => n + e.body.length + (e.question?.length ?? 0), 0);
  return { entries, used, limit: TRAINING_LIMIT, assistant: ai.provider ? { on: true, label: ai.provider.label } : { on: false, label: ai.reason } };
});

export const POST = adminRoute(async ({ req, actor }) => {
  const d = await checkTraining(await readBody(req, trainingSchema));
  const entry = await prisma.aiTraining.create({ data: { ...d, createdBy: actor.label ?? null } });
  await audit({ actor, action: "ai.training_added", entityType: "aiTraining", entityId: entry.id, summary: `Taught the AI assistant: ${(entry.question ?? entry.body).slice(0, 100)}`, metadata: d, req });
  return { entry };
}, 201);
