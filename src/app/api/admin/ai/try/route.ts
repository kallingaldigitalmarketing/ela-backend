import { z } from "zod";
import { prisma } from "@/lib/db";
import { AccountingError, adminRoute, readBody } from "@/lib/accounting/guard";
import { resolveProvider } from "@/lib/ai/config";
import { askAssistant, buildPrompt, guardPrices } from "@/lib/ai/assistant";

export const runtime = "nodejs";
export const maxDuration = 60;

const schema = z.object({ messages: z.array(z.object({ mine: z.boolean(), body: z.string().trim().min(1).max(2000) })).min(1).max(40) });

/**
 * POST /api/admin/ai/try — ask the assistant as a new customer would. It runs
 * the same prompt and checks as a real chat, but sends and saves nothing.
 */
export const POST = adminRoute(async ({ req }) => {
  const { messages } = await readBody(req, schema);
  const last = messages[messages.length - 1];
  if (!last.mine) throw new AccountingError("Type a message first.");
  const [ai, setting] = await Promise.all([resolveProvider(), prisma.storeSetting.findUnique({ where: { id: 1 }, select: { waOrderingEnabled: true } })]);
  if (!ai.provider) throw new AccountingError(`${ai.reason} Set it up in Settings first.`, 409);
  const ordering = setting?.waOrderingEnabled ?? true;
  const turns = await buildPrompt({
    ctx: { customer: null, orders: [], subscription: null, tickets: [] },
    phone: "(test)",
    profileName: null,
    history: messages.slice(-20).map((m) => ({ sender: m.mine ? "CUSTOMER" : "AI", body: m.body })),
    instructions: ai.instructions,
    ordering: ordering ? "Cart: empty." : null,
  });
  let raw;
  try {
    raw = await askAssistant(ai.provider, turns, last.body);
  } catch (e) {
    throw new AccountingError(`The AI couldn't reply (${(e as Error).message.slice(0, 160)}).`, 502);
  }
  const { answer, invented } = guardPrices(raw, turns[0].content, ordering);
  const dishes = answer.items.length ? await prisma.menuItem.findMany({ where: { id: { in: answer.items.map((i) => i.id) } }, select: { name: true } }) : [];
  return { reply: answer.reply, handoff: answer.handoff, reason: answer.reason, safety: answer.forced, action: ordering ? answer.action : "none", dishes: dishes.map((d) => d.name), priceBlocked: invented.length > 0 };
});
