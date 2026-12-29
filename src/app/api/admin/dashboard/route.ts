import { adminRoute } from "@/lib/accounting/guard";
import { dashboard, RANGES, type DashRange } from "@/lib/dashboard";

export const runtime = "nodejs";

/** GET /api/admin/dashboard?range=today|7d|30d|90d|12m — every figure on the admin home page. */
export const GET = adminRoute(async ({ query }) => {
  const r = query.get("range") as DashRange;
  return dashboard(RANGES.includes(r) ? r : "30d");
});
