import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/utils";
import { hashOtp, OTP_MAX_ATTEMPTS } from "@/lib/otp";
import { setSessionCookie } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { clientIp, forgive, hit, sameSecret, tooMany } from "@/lib/security";
import { securityAlert } from "@/lib/security-alert";

const schema = z.object({ phone: z.string().max(30), code: z.string().trim().regex(/^\d{6}$/), name: z.string().trim().max(80).optional() });

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  const phone = parsed.success ? normalizePhone(parsed.data.phone) : null;
  if (!parsed.success || !phone) {
    return NextResponse.json({ error: "Enter the 6-digit code" }, { status: 400 });
  }
  const { code, name } = parsed.data;

  const ip = clientIp(req);
  const mine = { name: "otp-check", id: phone, max: 15, seconds: 3600 };
  for (const rule of [{ name: "otp-check-ip", id: ip, max: 100, seconds: 3600 }, mine]) {
    const h = await hit(rule);
    if (h.ok) continue;
    await securityAlert({ action: "security.code_guessing", about: `${rule.name}:${rule.id}`, summary: `Too many wrong login codes for ${phone} from ${ip}. Further tries are blocked for now.`, metadata: { phone, ip, tries: h.count }, req });
    return tooMany(h.wait);
  }

  const otp = await prisma.otpCode.findFirst({
    where: { phone, consumed: false },
    orderBy: { createdAt: "desc" },
  });

  if (!otp) {
    return NextResponse.json({ error: "No active code. Request a new one." }, { status: 400 });
  }
  if (otp.expiresAt < new Date()) {
    return NextResponse.json({ error: "Code expired. Request a new one." }, { status: 400 });
  }
  // Each try is counted before it is checked, in one step, so guesses sent at the
  // same moment can't get past the limit.
  const counted = await prisma.otpCode.updateMany({ where: { id: otp.id, consumed: false, attempts: { lt: OTP_MAX_ATTEMPTS } }, data: { attempts: { increment: 1 } } });
  if (counted.count === 0) {
    return NextResponse.json({ error: "Too many attempts. Request a new code." }, { status: 429 });
  }

  if (!sameSecret(otp.codeHash, hashOtp(phone, code))) {
    await audit({ actor: { type: "system", label: phone }, action: "auth.customer_login_failed", entityType: "auth", summary: `Wrong login code for ${phone}`, req });
    return NextResponse.json({ error: "Incorrect code" }, { status: 400 });
  }

  // Success — a code works once, even if it is sent twice at the same moment.
  const used = await prisma.otpCode.updateMany({ where: { id: otp.id, consumed: false }, data: { consumed: true } });
  if (used.count === 0) return NextResponse.json({ error: "No active code. Request a new one." }, { status: 400 });
  await prisma.otpCode.updateMany({ where: { phone, consumed: false }, data: { consumed: true } });
  await forgive(mine);

  const customer = await prisma.customer.upsert({
    where: { phone },
    update: { source: "signup", lastLoginAt: new Date(), ...(name ? { name } : {}) },
    create: { phone, name: name || null, lastLoginAt: new Date() },
  });

  await setSessionCookie({
    sub: customer.id,
    role: "customer",
    phone: customer.phone,
    name: customer.name || undefined,
  });

  await audit({ actor: { type: "customer", id: customer.id, label: customer.phone }, action: "auth.customer_login", entityType: "auth", entityId: customer.id, summary: `Customer ${customer.phone} logged in`, req });

  return NextResponse.json({
    ok: true,
    user: { sub: customer.id, role: "customer", phone: customer.phone, name: customer.name },
  });
}
