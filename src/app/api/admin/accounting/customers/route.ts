import { adminRoute } from "@/lib/accounting/guard";
import { loadBooks } from "@/lib/accounting/books";
import { customerBalances } from "@/lib/accounting/reports";

export const runtime = "nodejs";

/** GET — one row per customer (by phone number, so nobody is listed twice). */
export const GET = adminRoute(async () => ({ customers: customerBalances(await loadBooks()) }));
