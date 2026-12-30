import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSession, setSessionCookie } from "@/lib/auth";
import { audit, actorFrom } from "@/lib/audit";
import { checkPassword, hashPassword, newPassword } from "@/lib/password";
import { limit } from "@/lib/security";

export const runtime = "nodejs";

const schema = z.object({ current: z.string().min(1).max(200), password: newPassword });

// POST /api/auth/staff/password — a signed-in staff member changes their own
// password. Every other device signed in to the account is signed out.
export async function POST(req: Request) {
  const s = await getSession();
  if (!s || s.role === "customer") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const blocked = await limit({ name: "password", id: s.sub, max: 5, seconds: 900 });
  if (blocked) return blocked;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.path[0] === "password" ? parsed.error.issues[0].message : "Enter your current password" }, { status: 400 });

  const staff = await prisma.staffUser.findUnique({ where: { id: s.sub } });
  if (!staff || !(await checkPassword(parsed.data.current, staff.passwordHash))) return NextResponse.json({ error: "Your current password is not right" }, { status: 400 });
  if (parsed.data.current === parsed.data.password) return NextResponse.json({ error: "Choose a password you haven't used here" }, { status: 400 });

  const { sessionVersion } = await prisma.staffUser.update({ where: { id: staff.id }, data: { passwordHash: await hashPassword(parsed.data.password), sessionVersion: { increment: 1 } } });
  await setSessionCookie({ sub: staff.id, role: s.role, username: staff.username, name: staff.name || undefined }, { version: sessionVersion });
  await audit({ actor: actorFrom(s), action: "staff.password_changed", entityType: "staffUser", entityId: staff.id, summary: `"${staff.username}" changed their password`, req });
  return NextResponse.json({ ok: true });
}
