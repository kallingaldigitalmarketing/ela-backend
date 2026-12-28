/** The accounting reports, grouped the way they are listed on screen. */
export const REPORT_GROUPS = [
  {
    group: "Business Overview",
    reports: [
      { name: "profit-loss", title: "Profit And Loss", about: "Income, costs and what is left", period: true },
      { name: "balance-sheet", title: "Balance Sheet", about: "What the business owns and owes on a day", period: false },
      { name: "cash-flow", title: "Cash Flow", about: "Money in and out of cash, bank and gateway", period: true },
    ],
  },
  {
    group: "Receivables",
    reports: [
      { name: "receivables-aging", title: "Receivables Aging", about: "Unpaid invoices by how late they are", period: false },
      { name: "sales-by-customer", title: "Sales By Customer", about: "Who buys the most", period: true },
      { name: "sales-by-item", title: "Sales By Item", about: "Dishes sold and what they earned", period: true },
    ],
  },
  {
    group: "Payables And Expenses",
    reports: [
      { name: "payables-aging", title: "Payables Aging", about: "Unpaid bills by how late they are", period: false },
      { name: "expenses-by-category", title: "Expenses By Category", about: "Where the money goes", period: true },
      { name: "expenses-by-vendor", title: "Purchases By Vendor", about: "Bills and expenses for each vendor", period: true },
    ],
  },
  {
    group: "Taxes",
    reports: [{ name: "gst-summary", title: "GST Summary", about: "GST on sales, refunds and purchases", period: true }],
  },
  {
    group: "Accountant",
    reports: [
      { name: "trial-balance", title: "Trial Balance", about: "Every account's balance; both sides must match", period: false },
      { name: "general-ledger", title: "General Ledger", about: "Opening, movement and closing for each account", period: true },
      { name: "journal-report", title: "Journal Report", about: "Every entry in the books, line by line", period: true },
      { name: "account-transactions", title: "Account Transactions", about: "All entries of one account", period: true },
    ],
  },
] as const;

export type ReportName = (typeof REPORT_GROUPS)[number]["reports"][number]["name"];
export const REPORT_LIST = REPORT_GROUPS.flatMap((g) => g.reports.map((r) => ({ ...r, group: g.group })));

export type ReportColumn = { key: string; label: string; kind: "text" | "money" | "date" | "int" };
export type ReportRow = {
  /** head = section title · row · sub = subtotal · total = final line */
  kind: "head" | "row" | "sub" | "total";
  cells: Record<string, string | number | null>;
  /** Opens this account's transactions, or this invoice. */
  accountId?: string;
  orderId?: string;
};
export type AccountingReport = { name: ReportName; title: string; from: string | null; to: string; columns: ReportColumn[]; rows: ReportRow[]; note?: string; warning?: string };
