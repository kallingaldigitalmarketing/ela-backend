import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { livePrisma } from "@/lib/db";
import { currentRun, endTest, leaveTest, startTest, switchTestUser } from "@/lib/test-mode";
import { testToken } from "@/lib/test-token";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The admin behind this request: signed in as one, or holding the signed test
 * cookie (which only an admin can get) while acting as a customer.
 */
async function adminId(): Promise<string | null> {
  const s = await getSession();
  const id = testToken()?.admin ?? (s?.role === "admin" ? s.sub : null);
  if (!id) return null;
  const staff = await livePrisma.staffUser.findUnique({ where: { id }, select: { active: true, role: true } });
  return staff?.active && staff.role === "ADMIN" ? id : null;
}

const no = () => NextResponse.json({ error: "Only an administrator can use Test Mode." }, { status: 403 });

/** GET /api/test-mode — is it on, and is it on in this browser? */
export async function GET() {
  if (!(await adminId())) return no();
  const run = await currentRun();
  return NextResponse.json({ on: run !== null, here: run !== null && testToken()?.run === run });
}

/** POST — turn it on here, or carry on as a customer / the admin while it is on. */
export async function POST(req: Request) {
  const id = await adminId();
  if (!id) return no();
  const parsed = z.object({ action: z.enum(["start", "customer", "admin"]) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { action } = parsed.data;
  try {
    if (!(await (action === "start" ? startTest(id) : switchTestUser(action)))) return NextResponse.json({ error: "Test Mode is off." }, { status: 409 });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error("[test-mode]", action, e);
    return NextResponse.json({ error: "Test Mode could not be started. Your real records were not changed." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

/** DELETE — turn it off and delete everything made in it. */
export async function DELETE() {
  const id = await adminId();
  if (!id) return no();
  try {
    await endTest(id);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error("[test-mode] end", e);
    return NextResponse.json({ error: "Test Mode could not be turned off. Please try again." }, { status: 500 });
  }
  await leaveTest();
  return NextResponse.json({ ok: true });
}
