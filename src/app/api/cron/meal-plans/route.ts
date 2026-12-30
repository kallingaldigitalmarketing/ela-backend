import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { generateMealPlanOrders } from "@/lib/meal-plan";
import { istDateKey } from "@/lib/delivery";
import { isCron, tidySecurity } from "@/lib/security";
import { resumeCampaigns } from "@/lib/campaigns";
import { syncCashfreeMemberships } from "@/lib/cashfree-memberships";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Also resumes a stalled WhatsApp campaign after the response (a ~40 s batch).
export const maxDuration = 60;

/**
 * Daily meal-plan order generation.
 *
 * Runs from Vercel Cron (which sends `Authorization: Bearer $CRON_SECRET`), and
 * can also be triggered by a logged-in admin from the Memberships screen.
 * Generating twice is harmless — the generator is idempotent per service date.
 */
async function run(req: Request, admin: boolean) {
  const { searchParams } = new URL(req.url);
  const date = searchParams.get("date") || istDateKey();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  // Only a signed-in admin may override a closed store; the scheduled run never does.
  const force = admin && searchParams.get("force") === "1";
  // First catch up on Cashfree AutoPay debits whose webhook didn't arrive, so meal plans use current memberships.
  const memberships = await syncCashfreeMemberships().catch(() => null);
  const result = await generateMealPlanOrders(date, { force });
  await tidySecurity().catch(() => {});
  // The same daily run picks up any WhatsApp campaign that stopped moving.
  const campaignsResumed = await resumeCampaigns().catch(() => 0);
  return NextResponse.json({ ...result, campaignsResumed, memberships });
}

/** Vercel Cron. A signed-in admin can't trigger it with a GET, so a link can't make them. */
export async function GET(req: Request) {
  return isCron(req) ? run(req, false) : NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

/** The "generate now" button on the Memberships screen. */
export async function POST(req: Request) {
  const admin = (await getSession())?.role === "admin";
  return admin || isCron(req) ? run(req, admin) : NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}
