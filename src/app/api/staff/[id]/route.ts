import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { audit, actorFrom } from "@/lib/audit";
import { hashPassword, newPassword } from "@/lib/password";

// PATCH /api/staff/[id] — admin: set a new password for a kitchen account, which
// signs it out everywhere. (Administrators change their own, with the current one.)
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (s?.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { id } = await params;
  const parsed = z.object({ password: newPassword }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid data" }, { status: 400 });
  const target = await prisma.staffUser.findUnique({ where: { id } });
  if (!target) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (target.role === "ADMIN") return NextResponse.json({ error: "Administrators change their own password" }, { status: 400 });

  await prisma.staffUser.update({ where: { id }, data: { passwordHash: await hashPassword(parsed.data.password), sessionVersion: { increment: 1 } } });
  await audit({ actor: actorFrom(s), action: "staff.password_reset", entityType: "staffUser", entityId: id, summary: `Set a new password for "${target.username}"`, req });
  return NextResponse.json({ ok: true });
}

// DELETE /api/staff/[id] — admin: remove a kitchen staff account.
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (s?.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { id } = await params;
  const target = await prisma.staffUser.findUnique({ where: { id } });
  if (!target) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (target.role === "ADMIN") {
    return NextResponse.json({ error: "Cannot delete an admin account" }, { status: 400 });
  }

  await prisma.staffUser.delete({ where: { id } });
  await audit({ actor: actorFrom(s), action: "staff.deleted", entityType: "staffUser", entityId: id, summary: `Removed kitchen account "${target.username}"`, metadata: { username: target.username }, req });
  return NextResponse.json({ ok: true });
}
