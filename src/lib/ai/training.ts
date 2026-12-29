import "server-only";
import { z } from "zod";
import { prisma } from "../db";
import { AccountingError, text } from "../accounting/guard";

export const trainingSchema = z.object({
  kind: z.enum(["QA", "FACT", "STYLE"]),
  question: text(300),
  body: z.string().trim().min(1, "Write what the assistant should know.").max(1500, "Keep each entry under 1,500 characters."),
  active: z.boolean().default(true),
});

/** Everything taught is sent with every reply, so the total stays small enough for any model. */
export const TRAINING_LIMIT = 20_000;

export async function checkTraining(d: z.infer<typeof trainingSchema>, exceptId?: string) {
  if (d.kind === "QA" && !d.question) throw new AccountingError("Write the question customers ask.");
  const others = await prisma.aiTraining.findMany({ where: exceptId ? { id: { not: exceptId } } : {} });
  const same = (s: string | null) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  if (others.some((o) => o.kind === d.kind && (d.kind === "QA" ? same(o.question) === same(d.question) : same(o.body) === same(d.body)))) throw new AccountingError("The assistant has already been taught this. Edit the existing entry instead.", 409);
  const used = others.filter((o) => o.active).reduce((n, o) => n + o.body.length + (o.question?.length ?? 0), 0);
  if (d.active && used + d.body.length + (d.question?.length ?? 0) > TRAINING_LIMIT) throw new AccountingError("The assistant's training is full. Shorten, turn off or delete an entry first.", 409);
  return { ...d, question: d.kind === "QA" ? d.question : null };
}
