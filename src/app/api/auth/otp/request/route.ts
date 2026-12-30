import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/utils";
import { generateOtp, hashOtp, OTP_TTL_MS } from "@/lib/otp";
import { sendOtp } from "@/lib/whatsapp";
import { isTest } from "@/lib/test-token";
import { audit } from "@/lib/audit";
import { clientIp, limit } from "@/lib/security";

const schema = z.object({ phone: z.string().max(30), mode: z.enum(["login", "signup"]).default("login") });

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  const phone = parsed.success ? normalizePhone(parsed.data.phone) : null;
  if (!parsed.success || !phone) {
    return NextResponse.json({ error: "Enter a valid phone number" }, { status: 400 });
  }
  const { mode } = parsed.data;

  // Every code costs a WhatsApp message, and the answers tell which numbers are
  // registered, so one place can only ask so often. (Mobile networks share
  // addresses between many people, hence the generous number.)
  const blocked = await limit({ name: "otp-ip", id: clientIp(req), max: 40, seconds: 3600 });
  if (blocked) return blocked;
  const existing = await prisma.customer.findUnique({ where: { phone } });

  // Login is only for already-registered numbers. New numbers must sign up first.
  if (mode === "login" && !existing) {
    return NextResponse.json(
      { error: "This mobile number is not registered with us. Please sign up to create a new account.", notRegistered: true },
      { status: 404 },
    );
  }

  // Basic throttle: don't allow more than 1 OTP per 30s per phone.
  const recent = await prisma.otpCode.findFirst({
    where: { phone, createdAt: { gt: new Date(Date.now() - 30_000) } },
    orderBy: { createdAt: "desc" },
  });
  if (recent) {
    return NextResponse.json({ error: "Please wait a moment before requesting another code." }, { status: 429 });
  }

  const tooOften = await limit({ name: "otp-phone", id: phone, max: 6, seconds: 3600 }, { name: "otp-phone-day", id: phone, max: 15, seconds: 86_400 });
  if (tooOften) return tooOften;

  const code = generateOtp();
  const otpRow = await prisma.otpCode.create({
    data: {
      phone,
      codeHash: hashOtp(phone, code),
      expiresAt: new Date(Date.now() + OTP_TTL_MS),
    },
  });

  // Test Mode sends nothing: the code is shown on the login page instead.
  if (isTest()) return NextResponse.json({ ok: true, via: "test", testCode: code, registered: Boolean(existing) });

  const result = await sendOtp(phone, code);
  if (!result.ok) {
    // Nothing was delivered, so don't let this attempt trip the 30s throttle —
    // the customer must be able to retry immediately.
    await prisma.otpCode.delete({ where: { id: otpRow.id } }).catch(() => {});
    // eslint-disable-next-line no-console
    console.error("[OTP] delivery failed for", phone, "-", result.error);
    await audit({
      actor: { type: "system", label: phone },
      action: "auth.otp_failed",
      entityType: "auth",
      summary: `OTP delivery failed for ${phone}`,
      metadata: { error: result.error ?? null },
      req,
    });
    // The reason is in the audit log for the shop, never in the answer.
    return NextResponse.json({ error: "Could not send the code. Please try again in a moment." }, { status: 502 });
  }

  await audit({ actor: { type: "system", label: phone }, action: "auth.otp_requested", entityType: "auth", summary: `OTP sent to ${phone} (${result.via}, ${mode})`, req });
  return NextResponse.json({ ok: true, via: result.via, registered: Boolean(existing) });
}
