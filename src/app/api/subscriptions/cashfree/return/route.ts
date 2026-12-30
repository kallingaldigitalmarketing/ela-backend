import { NextResponse } from "next/server";
import { hit } from "@/lib/security";
import { syncCashfreeMembership } from "@/lib/cashfree-memberships";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET|POST /api/subscriptions/cashfree/return?s=<membership id> — where Cashfree
 * sends the customer after the AutoPay approval (it may POST). Nothing in the
 * request is trusted: the membership is re-read from Cashfree, then the
 * customer lands on /membership with the outcome.
 */
async function handle(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("s") || "";
  let outcome = "pending";
  try {
    if (!(await hit({ name: "cf-return", id, max: 20, seconds: 600 })).ok) return NextResponse.redirect(new URL("/membership?autopay=pending", url.origin), 303);
    const r = await syncCashfreeMembership(id, { type: "system", label: "cashfree-return" });
    if (r?.status === "ACTIVE") outcome = "active";
    else if (r && r.status !== "CREATED") outcome = "failed";
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error("[Cashfree] membership return check failed:", id, (e as Error).message);
  }
  return NextResponse.redirect(new URL(`/membership?autopay=${outcome}`, url.origin), 303);
}

export const GET = handle;
export const POST = handle;
