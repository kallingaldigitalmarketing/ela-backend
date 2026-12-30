import "server-only";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { liveTable, livePrisma } from "./db";

export { clientIp } from "./client-ip";

/**
 * True on the hosted site. Codes and messages are only ever printed to the
 * server log on a developer's own machine, whatever OTP_DEV_MODE says.
 */
export const HOSTED = Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.VERCEL_URL || process.env.AWS_LAMBDA_FUNCTION_NAME);

/** Compares two secrets without giving away how much of them matched. */
export function sameSecret(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const h = (s: string) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

/** Our own scheduled job (or a campaign continuing itself), carrying CRON_SECRET. */
export function isCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && sameSecret(req.headers.get("authorization"), `Bearer ${secret}`);
}

export type Rule = { name: string; id: string; max: number; seconds: number };

const keyOf = (r: Pick<Rule, "name" | "id">) => `${r.name}:${crypto.createHash("sha256").update(r.id).digest("hex").slice(0, 32)}`;

/**
 * Counts one attempt and says whether it is within the limit. Counted in the
 * database in a single statement, so attempts sent at the same moment (or to
 * different servers) can't slip past each other.
 */
export async function hit(r: Rule): Promise<{ ok: boolean; count: number; wait: number }> {
  const t = liveTable("RateLimit");
  const rows = await livePrisma.$queryRaw<{ count: number; wait: number }[]>`
    INSERT INTO ${t} AS r ("key", "count", "resetAt")
    VALUES (${keyOf(r)}, 1, (now() AT TIME ZONE 'utc') + make_interval(secs => ${r.seconds}::float8))
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN r."resetAt" <= (now() AT TIME ZONE 'utc') THEN 1 ELSE r."count" + 1 END,
      "resetAt" = CASE WHEN r."resetAt" <= (now() AT TIME ZONE 'utc') THEN EXCLUDED."resetAt" ELSE r."resetAt" END
    RETURNING "count", GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("resetAt" - (now() AT TIME ZONE 'utc')))))::int AS wait`;
  const { count, wait } = rows[0];
  return { ok: count <= r.max, count, wait };
}

/** Forgets the attempts so far (after a correct sign-in). */
export async function forgive(...rules: Pick<Rule, "name" | "id">[]) {
  await livePrisma.rateLimit.deleteMany({ where: { key: { in: rules.map(keyOf) } } });
}

export function tooMany(wait: number, error?: string) {
  const mins = Math.ceil(wait / 60);
  return NextResponse.json(
    { error: error ?? `Too many attempts. Please try again in ${mins <= 1 ? "a minute" : `${mins} minutes`}.` },
    { status: 429, headers: { "Retry-After": String(wait) } },
  );
}

/** Counts this request against each rule; the "too many" answer if one is used up, otherwise null. */
export async function limit(...rules: Rule[]): Promise<NextResponse | null> {
  for (const r of rules) {
    const h = await hit(r);
    if (!h.ok) return tooMany(h.wait);
  }
  return null;
}

/** Clears counters and signed-out sessions that have run out (daily job). */
export async function tidySecurity() {
  const now = new Date();
  await livePrisma.rateLimit.deleteMany({ where: { resetAt: { lt: now } } });
  await livePrisma.revokedSession.deleteMany({ where: { expiresAt: { lt: now } } });
}
