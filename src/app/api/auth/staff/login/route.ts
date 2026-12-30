import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { setSessionCookie, type Role } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { checkPassword, hashPassword, isWellKnown, needsRehash } from "@/lib/password";
import { clientIp, forgive, hit, tooMany } from "@/lib/security";
import { securityAlert } from "@/lib/security-alert";

export const runtime = "nodejs";

const schema = z.object({ username: z.string().trim().min(1).max(60), password: z.string().min(1).max(200) });

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Username and password required" }, { status: 400 });
  const { username, password } = parsed.data;
  const ip = clientIp(req);
  const who = username.toLowerCase();

  // Counted before the password is checked, so guesses sent all at once are limited too.
  // From one place: 5 tries at an account in 15 minutes. From everywhere: 40 an hour,
  // high enough that a stranger can't easily lock the real owner out.
  const mine = { name: "login", id: `${who}|${ip}`, max: 5, seconds: 900 };
  const account = { name: "login-account", id: who, max: 40, seconds: 3600 };
  const place = { name: "login-ip", id: ip, max: 30, seconds: 900 };
  for (const rule of [place, mine, account]) {
    const h = await hit(rule);
    if (h.ok) continue;
    await securityAlert({ action: "security.login_blocked", about: `${rule.name}:${rule.id}`, summary: `Too many failed sign-ins for "${username}" from ${ip}. Further tries are blocked for now.`, metadata: { username, ip, tries: h.count }, req });
    return tooMany(h.wait);
  }

  const staff = await prisma.staffUser.findUnique({ where: { username } });
  const ok = await checkPassword(password, staff?.active ? staff.passwordHash : null);
  if (!staff || !ok) {
    await audit({ actor: { type: "system", label: username }, action: "auth.staff_login_failed", entityType: "auth", entityId: staff?.id, summary: `Failed login for "${username}" (${staff?.active ? "bad password" : "unknown/inactive"})`, req });
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }
  await forgive(mine, account);
  if (needsRehash(staff.passwordHash)) await prisma.staffUser.update({ where: { id: staff.id }, data: { passwordHash: await hashPassword(password) } });

  const role: Role = staff.role === "ADMIN" ? "admin" : "kitchen";
  if (role === "admin") await noticeNewDevice(staff, ip, req);
  await setSessionCookie({ sub: staff.id, role, username: staff.username, name: staff.name || undefined }, { version: staff.sessionVersion });
  await audit({ actor: { type: role, id: staff.id, label: staff.username }, action: "auth.staff_login", entityType: "auth", entityId: staff.id, summary: `${role} "${staff.username}" signed in`, req });

  return NextResponse.json({
    ok: true,
    user: { sub: staff.id, role, username: staff.username, name: staff.name },
    ...(isWellKnown(password) ? { weakPassword: true } : {}),
  });
}

/** A browser without its version numbers, so an update doesn't look like a new device. */
const device = (ua: string | null) => (ua ?? "").replace(/[\d._]+/g, "").slice(0, 300);

/** An administrator signing in from a kind of browser not seen in the last 90 days. */
async function noticeNewDevice(staff: { id: string; username: string }, ip: string, req: Request) {
  const seen = await prisma.auditLog.findMany({
    where: { action: "auth.staff_login", actorId: staff.id, createdAt: { gt: new Date(Date.now() - 90 * 86_400_000) } },
    select: { userAgent: true },
    distinct: ["userAgent"],
    take: 200,
  });
  if (!seen.length || seen.some((x) => device(x.userAgent) === device(req.headers.get("user-agent")))) return;
  await securityAlert({ action: "security.new_device", about: `${staff.id}:${device(req.headers.get("user-agent"))}`, summary: `"${staff.username}" signed in on a new device or browser (from ${ip}). If this wasn't you, change the password.`, actor: { type: "admin", id: staff.id, label: staff.username }, req });
}
