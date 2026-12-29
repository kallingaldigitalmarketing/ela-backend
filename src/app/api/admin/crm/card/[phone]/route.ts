import { AccountingError, adminRoute } from "@/lib/accounting/guard";
import { crmCard } from "@/lib/crm";

export const runtime = "nodejs";

/** GET /api/admin/crm/card/[phone] — one customer's card with their whole history. */
export const GET = adminRoute<{ phone: string }>(async ({ params }) => {
  const card = await crmCard(params.phone);
  if (!card) throw new AccountingError("There is no customer with this number.", 404);
  return { card };
});
