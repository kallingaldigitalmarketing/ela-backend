import "server-only";
import crypto from "node:crypto";
// Read directly (not through cookies()) because the database client has to be
// chosen synchronously, and pages built ahead of time must stay live and static.
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";

/**
 * Test Mode, per browser. An administrator who turns it on gets a signed
 * cookie naming a test run; every request carrying it uses that run's own copy
 * of the tables (lib/db). Webhooks, the daily job and everyone else's requests
 * have no such cookie, so they are always live.
 */
export const TEST_COOKIE = "ela_test";
export const TEST_MAX_AGE = 60 * 60 * 12;

export type TestToken = { run: string; admin: string; exp: number };

const RUN = /^[a-z0-9]{8,24}$/;

function sign(body: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 16) throw new Error("JWT_SECRET is not set (min 16 chars). Add it to .env");
  return crypto.createHmac("sha256", secret).update(`test-mode:${body}`).digest("base64url");
}

export function makeTestToken(run: string, admin: string): string {
  const body = Buffer.from(JSON.stringify({ run, admin, exp: Date.now() + TEST_MAX_AGE * 1000 } satisfies TestToken)).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function readTestToken(value: string | undefined): TestToken | null {
  if (!value) return null;
  try {
    const [body, sig] = value.split(".");
    const want = Buffer.from(sign(body));
    const got = Buffer.from(sig ?? "");
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
    const t = JSON.parse(Buffer.from(body, "base64url").toString()) as TestToken;
    return RUN.test(t.run) && t.exp > Date.now() ? t : null;
  } catch {
    return null;
  }
}

/** The test run this request belongs to, or null when it is live. */
export function testToken(): TestToken | null {
  const store = workUnitAsyncStorage.getStore();
  if (store?.type !== "request") return null;
  return readTestToken(store.cookies.get(TEST_COOKIE)?.value);
}

export const isTest = () => testToken() !== null;
