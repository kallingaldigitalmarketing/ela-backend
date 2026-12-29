import { z } from "zod";
import { adminRoute, readBody } from "@/lib/accounting/guard";
import { clearRecords, GROUPS, recordCounts } from "@/lib/clear-records";

export const runtime = "nodejs";
export const maxDuration = 60;

/** GET /api/admin/records — how many trial records there are to clear. */
export const GET = adminRoute(() => recordCounts());

/** POST — deletes the chosen kinds of record, for good. */
export const POST = adminRoute(async ({ req, actor }) => {
  const d = await readBody(
    req,
    z.object({
      groups: z.array(z.enum(GROUPS)).min(1, "Choose what to delete."),
      confirm: z.string().refine((v) => v === "DELETE", "Type DELETE to confirm."),
      asOf: z.string().datetime(),
      paidHandled: z.boolean().default(false),
      restock: z.boolean().default(true),
    }),
  );
  return clearRecords({ ...d, asOf: new Date(Math.min(Date.parse(d.asOf), Date.now())), actor, req });
});
