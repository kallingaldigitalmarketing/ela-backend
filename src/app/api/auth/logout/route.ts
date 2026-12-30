import { NextResponse } from "next/server";
import { clearSessionCookie, clearTestCookie, getSession, revokeSession } from "@/lib/auth";
import { isTest } from "@/lib/test-token";
import { audit, actorFrom } from "@/lib/audit";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const session = await getSession();
  if (session) {
    await audit({ actor: actorFrom(session), action: "auth.logout", entityType: "auth", entityId: session.sub, summary: "Signed out", req });
  }
  await revokeSession();
  await clearSessionCookie();
  if (isTest()) await clearTestCookie();
  return NextResponse.json({ ok: true });
}
