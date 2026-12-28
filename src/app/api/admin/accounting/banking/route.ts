import { AccountingError, adminRoute } from "@/lib/accounting/guard";
import { loadBooks } from "@/lib/accounting/books";
import { accountTransactions } from "@/lib/accounting/reports";
import { balanceOf, totals } from "@/lib/accounting/ledger";

export const runtime = "nodejs";

/** GET — cash, bank and gateway balances; ?account=<id> adds that account's transactions. */
export const GET = adminRoute(async ({ query }) => {
  const b = await loadBooks();
  const t = totals(b.entries, null, null);
  const id = query.get("account");
  const account = id ? b.accounts.find((a) => a.id === id) : null;
  if (id && !account) throw new AccountingError("Account not found.", 404);
  return {
    accounts: b.accounts.filter((a) => a.isMoney && (a.active || balanceOf(t, a) !== 0)).map((a) => ({ ...a, balance: balanceOf(t, a) })),
    transactions: account ? accountTransactions(b, account, query.get("from"), query.get("to")) : undefined,
  };
});
