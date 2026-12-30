import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { PrismaClient } from "@prisma/client";
import { livePrisma, testClient, testSchema } from "./db";
import { clearSessionCookie, setSessionCookie } from "./auth";
import { makeTestToken, TEST_COOKIE, TEST_MAX_AGE, testToken } from "./test-token";
import ddl from "./test-schema.json";

/**
 * Test Mode (Settings → Test Mode). Turning it on makes a separate set of
 * tables beside the real ones, filled with a copy of the shop's set-up but no
 * customers, orders or money. Turning it off drops those tables, so everything
 * created in it is gone; the real records were never involved.
 */
const RUN_SCHEMA = "^ela_test_[a-z0-9]{8,24}$";

/** Set-up that is copied in, parents before children. */
const COPY = ["storeSetting", "aiSetting", "aiTraining", "account", "accountingSetting", "staffUser", "menuItem", "siteContent", "deliveryLocation", "deliverySlot", "slotBlock", "coupon", "review", "subscriptionPlan", "planMealItem", "waTemplate"] as const;

export async function currentRun(): Promise<string | null> {
  const rows = await livePrisma.$queryRaw<{ name: string }[]>`SELECT nspname::text AS name FROM pg_catalog.pg_namespace WHERE nspname ~ ${RUN_SCHEMA} ORDER BY nspname DESC LIMIT 1`;
  return rows[0]?.name.slice("ela_test_".length) ?? null;
}

type Table = { findMany(): Promise<Record<string, unknown>[]>; createMany(a: { data: Record<string, unknown>[] }): Promise<unknown> };

async function createRun(): Promise<string> {
  const run = Date.now().toString(36) + crypto.randomBytes(3).toString("hex");
  const made = await livePrisma.$transaction(
    async (tx) => {
      // Two presses at once still make one copy.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(727401)`;
      const there = await tx.$queryRaw<{ name: string }[]>`SELECT nspname::text AS name FROM pg_catalog.pg_namespace WHERE nspname ~ ${RUN_SCHEMA} LIMIT 1`;
      if (there[0]) return there[0].name.slice("ela_test_".length);
      await tx.$executeRawUnsafe(`CREATE SCHEMA "${testSchema(run)}"`);
      // LOCAL: lasts for this transaction only, so a pooled connection goes back unchanged.
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${testSchema(run)}"`);
      await tx.$executeRawUnsafe(`DO $ela$ BEGIN\n${ddl.sql}\nEND $ela$`);
      return run;
    },
    { timeout: 40_000, maxWait: 10_000 },
  );
  if (made !== run) return made;

  try {
    const test = testClient(run);
    const from = livePrisma as unknown as Record<string, Table>;
    const to = test as unknown as Record<string, Table>;
    for (const m of COPY) {
      const rows = await from[m].findMany();
      // An empty JSON column can't be written as null; leaving it out means the same.
      if (rows.length) await to[m].createMany({ data: rows.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null))) });
    }
    await test.storeSetting.updateMany({ data: { acceptingOrders: true } });
  } catch (e) {
    await dropRuns();
    throw e;
  }
  return run;
}

async function dropRuns(): Promise<void> {
  const rows = await livePrisma.$queryRaw<{ name: string }[]>`SELECT nspname::text AS name FROM pg_catalog.pg_namespace WHERE nspname ~ ${RUN_SCHEMA}`;
  for (const { name } of rows) {
    // The name comes from the pattern above, which is all that may ever be dropped here.
    if (!new RegExp(RUN_SCHEMA).test(name)) continue;
    await livePrisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
  }
}

const staffSession = async (db: PrismaClient, id: string) => {
  const s = await db.staffUser.findUnique({ where: { id } });
  return s && s.active && s.role === "ADMIN" ? { user: { sub: s.id, role: "admin" as const, username: s.username, name: s.name || undefined }, version: s.sessionVersion } : null;
};

/** The admin's session version inside the test copy, which a later password change doesn't reach. */
const copiedVersion = async (run: string, id: string) => (await testClient(run).staffUser.findUnique({ where: { id }, select: { sessionVersion: true } }))?.sessionVersion ?? 0;

async function log(adminId: string, action: string, summary: string) {
  const a = await livePrisma.staffUser.findUnique({ where: { id: adminId }, select: { username: true } });
  await livePrisma.auditLog.create({ data: { actorType: "admin", actorId: adminId, actorLabel: a?.username ?? null, action, entityType: "storeSetting", summary } }).catch(() => {});
}

/** Puts this admin's browser into Test Mode, making the copy if there isn't one. */
export async function startTest(adminId: string) {
  const admin = await staffSession(livePrisma, adminId);
  if (!admin) return false;
  const existing = await currentRun();
  const run = existing ?? (await createRun());
  (await cookies()).set(TEST_COOKIE, makeTestToken(run, adminId), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: TEST_MAX_AGE });
  await setSessionCookie(admin.user, { test: run, version: await copiedVersion(run, adminId) });
  if (!existing) await log(adminId, "testmode.on", "Turned Test Mode on");
  return true;
}

/** In Test Mode: carry on as a customer on the website, or as the admin again. */
export async function switchTestUser(as: "customer" | "admin") {
  const t = testToken();
  if (!t) return false;
  const db = testClient(t.run);
  if (as === "admin") {
    const admin = await staffSession(livePrisma, t.admin);
    if (!admin) return false;
    await setSessionCookie(admin.user, { test: t.run, version: await copiedVersion(t.run, t.admin) });
    return true;
  }
  const phone = "910000000001";
  const c = await db.customer.upsert({ where: { phone }, update: {}, create: { phone, name: "Test Customer" } });
  await setSessionCookie({ sub: c.id, role: "customer", phone: c.phone, name: c.name || undefined }, { test: t.run });
  return true;
}

/** Takes this browser back to the real records, signed in as the admin it was. */
export async function leaveTest() {
  const t = testToken();
  (await cookies()).set(TEST_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  if (!t) return;
  const admin = await staffSession(livePrisma, t.admin);
  if (admin) await setSessionCookie(admin.user, { test: null, version: admin.version });
  else await clearSessionCookie();
}

/** Turns Test Mode off everywhere and deletes everything made in it. */
export async function endTest(adminId: string) {
  await dropRuns();
  await log(adminId, "testmode.off", "Turned Test Mode off and deleted everything made in it");
}
