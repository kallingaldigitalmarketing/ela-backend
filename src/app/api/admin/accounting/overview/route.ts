import { adminRoute } from "@/lib/accounting/guard";
import { loadBooks } from "@/lib/accounting/books";
import { overview } from "@/lib/accounting/reports";

export const runtime = "nodejs";

/** GET — the accounting home page. */
export const GET = adminRoute(async () => overview(await loadBooks()));
