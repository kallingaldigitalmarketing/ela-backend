import "server-only";
import crypto from "node:crypto";

/** 6-digit numeric OTP. */
export function generateOtp(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Keyed hash of a code, tied to the phone it was sent to, for at-rest comparison. */
export function hashOtp(phone: string, code: string): string {
  const pepper = process.env.JWT_SECRET;
  if (!pepper || pepper.length < 16) throw new Error("JWT_SECRET is not set (min 16 chars). Add it to .env");
  return crypto.createHmac("sha256", pepper).update(`otp:${phone}:${code}`).digest("hex");
}

export const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const OTP_MAX_ATTEMPTS = 5;
