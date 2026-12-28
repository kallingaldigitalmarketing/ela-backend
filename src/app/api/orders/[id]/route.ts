import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { actorFrom } from "@/lib/audit";
import { deleteOrder, OrderDeleteError } from "@/lib/order-delete";

// GET /api/orders/[id] — owner customer or any staff.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const order = await prisma.order.findUnique({ where: { id }, include: { items: true } });
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });

  if (s.role === "customer" && order.customerId !== s.sub) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  return NextResponse.json({ order });
}

const deleteSchema = z.object({
  reason: z.string().trim().max(200).default(""),
  /** Put the dishes back into stock (the kitchen never cooked them). */
  restock: z.boolean().default(false),
});

// DELETE /api/orders/[id] — admin only: removes the order for good.
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (s?.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const parsed = deleteSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { id } = await params;
  try {
    return NextResponse.json({ ok: true, ...(await deleteOrder({ orderId: id, ...parsed.data, actor: actorFrom(s), req })) });
  } catch (e) {
    if (e instanceof OrderDeleteError) return NextResponse.json({ error: e.message }, { status: e.httpStatus });
    throw e;
  }
}
