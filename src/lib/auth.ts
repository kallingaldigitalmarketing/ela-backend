import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify, type JWTPayload } from "jose";
import { livePrisma, prisma } from "./db";
import { TEST_COOKIE, TEST_MAX_AGE, testToken } from "./test-token";

export type Role = "customer" | "kitchen" | "admin";

export type SessionUser = {
  sub: string; // customer id or staff id
  role: Role;
  name?: string;
  phone?: string;
  username?: string;
};

const COOKIE = "ela_session";
const MAX_AGE = 60 * 60 * 24 * 30; // customers: 30 days
const STAFF_MAX_AGE = 60 * 60 * 24 * 7; // staff: a week

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 16) {
    throw new Error("JWT_SECRET is not set (min 16 chars). Add it to .env");
  }
  return new TextEncoder().encode(s);
}

const ageFor = (role: Role, test: string | null) => (test ? TEST_MAX_AGE : role === "customer" ? MAX_AGE : STAFF_MAX_AGE);

/**
 * `test`: the test run a login belongs to. It is only good for that run, and a real login never works in Test Mode.
 * `version`: a staff account's sessionVersion; changing the password makes earlier sessions worthless.
 */
export async function signSession(user: SessionUser, test: string | null, version = 0): Promise<string> {
  return new SignJWT({ ...user, ver: version, ...(test ? { test } : {}) })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${ageFor(user.role, test)}s`)
    .sign(secret());
}

export async function setSessionCookie(user: SessionUser, opts: { test?: string | null; version?: number } = {}) {
  const test = opts.test === undefined ? (testToken()?.run ?? null) : opts.test;
  const token = await signSession(user, test, opts.version);
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ageFor(user.role, test),
  });
}

/** Ends this session for good: a copy of the cookie stops working too. */
export async function revokeSession() {
  const p = await readToken();
  if (!p?.jti || !p.exp) return;
  await livePrisma.revokedSession.createMany({ data: [{ id: p.jti, expiresAt: new Date(p.exp * 1000) }], skipDuplicates: true });
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.set(COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
}

/** Signing out also takes this browser out of Test Mode. */
export async function clearTestCookie() {
  (await cookies()).set(TEST_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
}

async function readToken(): Promise<JWTPayload | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    return (payload.test ?? null) === (testToken()?.run ?? null) ? payload : null;
  } catch {
    return null;
  }
}

/**
 * Who is making this request. The cookie alone is not enough: the account must
 * still exist and be active, with the same role and password as when it signed
 * in, and the session must not have been signed out.
 */
export async function getSession(): Promise<SessionUser | null> {
  const p = await readToken();
  if (!p?.sub) return null;
  const role = p.role as Role;
  const base = { sub: p.sub, name: p.name as string | undefined, phone: p.phone as string | undefined, username: p.username as string | undefined };
  try {
    const signedOut = p.jti ? livePrisma.revokedSession.findUnique({ where: { id: p.jti }, select: { id: true } }) : null;
    if (role === "customer") {
      const [c, out] = await Promise.all([prisma.customer.findUnique({ where: { id: p.sub }, select: { id: true } }), signedOut]);
      return c && !out ? { ...base, role } : null;
    }
    // Sessions from before staff were limited to a week end on time as well.
    if (!p.iat || Date.now() / 1000 - p.iat > STAFF_MAX_AGE) return null;
    const [s, out] = await Promise.all([prisma.staffUser.findUnique({ where: { id: p.sub }, select: { active: true, role: true, sessionVersion: true } }), signedOut]);
    if (!s?.active || out || s.sessionVersion !== Number(p.ver ?? 0)) return null;
    const now: Role = s.role === "ADMIN" ? "admin" : "kitchen";
    return now === role ? { ...base, role } : null;
  } catch (e) {
    // The test copy this session belonged to is gone (Test Mode was turned off elsewhere).
    if (testToken()) return null;
    throw e;
  }
}

/** Returns the session if its role is allowed, else null. */
export async function requireRole(...roles: Role[]): Promise<SessionUser | null> {
  const s = await getSession();
  if (!s) return null;
  if (roles.length && !roles.includes(s.role)) return null;
  return s;
}

export const isStaff = (r?: Role) => r === "admin" || r === "kitchen";
