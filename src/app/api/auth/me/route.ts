import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getMembership, NO_MEMBERSHIP } from "@/lib/membership";
import { currentRun, leaveTest } from "@/lib/test-mode";
import { testToken } from "@/lib/test-token";

export async function GET() {
  const t = testToken();
  // Turned off from another device: bring this browser back to the real records.
  if (t && (await currentRun()) !== t.run) {
    await leaveTest();
    return NextResponse.json({ user: null, membership: NO_MEMBERSHIP, test: false, testEnded: true });
  }
  const user = await getSession();
  // Membership drives the premium UI (badge, gold theme) and benefit hints.
  const membership = user?.role === "customer" ? await getMembership(user.sub) : NO_MEMBERSHIP;
  return NextResponse.json({ user, membership, test: t !== null });
}
