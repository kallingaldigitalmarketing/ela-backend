import { AccountingError, adminRoute } from "@/lib/accounting/guard";
import { loadBooks } from "@/lib/accounting/books";
import { buildAccountingReport, isReportName } from "@/lib/accounting/reports";
import { fiscalYearStart } from "@/lib/accounting/ledger";

export const runtime = "nodejs";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** GET ?from&to&account — one report (see REPORTS in lib/accounting/report-list). */
export const GET = adminRoute<{ name: string }>(async ({ params, query }) => {
  if (!isReportName(params.name)) throw new AccountingError("Unknown report.", 404);
  const b = await loadBooks();
  const to = DAY.test(query.get("to") ?? "") ? query.get("to")! : b.today;
  const from = DAY.test(query.get("from") ?? "") ? query.get("from")! : fiscalYearStart(to);
  if (from > to) throw new AccountingError("The start date must be before the end date.");
  return buildAccountingReport(params.name, b, { from, to, accountId: query.get("account") });
});
