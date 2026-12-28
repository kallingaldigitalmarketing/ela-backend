import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { adminRoute, readBody } from "@/lib/accounting/guard";
import { checkTraining, trainingSchema } from "@/lib/ai/training";

export const runtime = "nodejs";

export const PATCH = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const d = await checkTraining(await readBody(req, trainingSchema), params.id);
  const entry = await prisma.aiTraining.update({ where: { id: params.id }, data: d });
  await audit({ actor, action: "ai.training_updated", entityType: "aiTraining", entityId: entry.id, summary: `Changed the AI assistant's training: ${(entry.question ?? entry.body).slice(0, 100)}`, metadata: d, req });
  return { entry };
});

export const DELETE = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const e = await prisma.aiTraining.delete({ where: { id: params.id } });
  await audit({ actor, action: "ai.training_deleted", entityType: "aiTraining", entityId: e.id, summary: `Removed from the AI assistant's training: ${(e.question ?? e.body).slice(0, 100)}`, metadata: { question: e.question, body: e.body }, req });
  return { ok: true };
});
