import "server-only";
import { prisma } from "../db";
import { addDays } from "../delivery";
import { normalizePhone } from "../utils";
import type { Books } from "./books";
import { AccountingError } from "./guard";
import {
  AGE_BUCKETS,
  ageBucket,
  balanceOf,
  billState,
  debitNatured,
  ENTRY_LABEL,
  fiscalYearStart,
  gstInside,
  invoiceState,
  netProfit,
  sumType,
  totals,
  type AccountRow,
  type AccountType,
  type Entry,
} from "./ledger";
import { REPORT_LIST, type AccountingReport, type ReportColumn, type ReportName, type ReportRow } from "./report-list";

export const isReportName = (s: string): s is ReportName => REPORT_LIST.some((r) => r.name === s);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Invoiced, received, outstanding and overdue per customer — one row per phone number. */
export function customerBalances(b: Books) {
  const map = new Map<string, { key: string; customerId: string | null; name: string; phone: string; invoices: number; invoiced: number; received: number; outstanding: number; overdue: number; credit: number; last: string }>();
  const row = (phone: string, name: string, date: string, customerId: string | null) => {
    const key = normalizePhone(phone) ?? phone;
    const cur = map.get(key) ?? { key, customerId, name, phone, invoices: 0, invoiced: 0, received: 0, outstanding: 0, overdue: 0, credit: 0, last: "" };
    // The latest name wins; the CRM record is kept once known.
    if (date >= cur.last) {
      cur.last = date;
      cur.name = name;
    }
    cur.customerId ??= customerId;
    map.set(key, cur);
    return cur;
  };
  for (const o of b.invoices) {
    const s = invoiceState(o, b.today);
    const r = row(o.customerPhone, o.customerName, o.date, o.customerId);
    r.invoices++;
    if (s.status !== "VOID") r.invoiced += s.total;
    r.received += s.received - s.refunded;
    r.outstanding += s.balance;
    r.credit += s.credit;
    if (s.status === "OVERDUE") r.overdue += s.balance;
  }
  for (const c of b.charges) {
    const r = row(c.phone, c.customerName, c.date, c.customerId);
    r.invoices++;
    r.invoiced += c.amount * 100;
    r.received += c.amount * 100;
  }
  return [...map.values()].sort((x, y) => y.outstanding - x.outstanding || y.invoiced - x.invoiced);
}

const isMoneyOf = (accounts: AccountRow[]) => {
  const ids = new Set(accounts.filter((a) => a.isMoney).map((a) => a.id));
  return (id: string) => ids.has(id);
};

/** "2026-12-01" → "01 Dec 2026" */
const longDate = (d: string) => `${d.slice(8)} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

/** The accounting home page: balances, this year month by month, top costs. */
export function overview(b: Books) {
  const { accounts, entries, today } = b;
  const all = totals(entries, null, null);
  const fy = fiscalYearStart(today);
  const thisYear = totals(entries, fy, today);
  const month = `${today.slice(0, 7)}-01`;
  const thisMonth = totals(entries, month, today);
  const money = isMoneyOf(accounts);
  const moneyBalance = (t: Map<string, { debit: number; credit: number }>) => accounts.filter((a) => a.isMoney).reduce((n, a) => n + balanceOf(t, a), 0);

  const receivables = [0, 0, 0, 0, 0];
  let refundsDue = 0;
  for (const o of b.invoices) {
    const s = invoiceState(o, today);
    if (s.balance > 0) receivables[ageBucket(o.dueDate, today)] += s.balance;
    if (s.status === "VOID") refundsDue += s.credit;
  }
  const payables = [0, 0, 0, 0, 0];
  for (const bill of b.bills) {
    const s = billState(bill, today);
    if (s.balance > 0) payables[ageBucket(bill.dueDate, today)] += s.balance;
  }

  const startYear = Number(fy.slice(0, 4));
  const months = Array.from({ length: 12 }, (_, i) => {
    const y = startYear + (i >= 9 ? 1 : 0);
    const m = ((i + 3) % 12) + 1;
    return { key: `${y}-${String(m).padStart(2, "0")}`, label: `${MONTHS[m - 1]} ${String(y).slice(2)}`, income: 0, expense: 0, cashIn: 0, cashOut: 0 };
  });
  const byMonth = new Map(months.map((m) => [m.key, m]));
  const type = new Map(accounts.map((a) => [a.id, a.type]));
  for (const e of entries) {
    const m = byMonth.get(e.date.slice(0, 7));
    if (!m || e.date > today) continue;
    for (const l of e.lines) {
      const t = type.get(l.accountId);
      if (t === "INCOME") m.income += l.credit - l.debit;
      if (t === "COGS" || t === "EXPENSE") m.expense += l.debit - l.credit;
    }
    // Moving money between own accounts is neither in nor out.
    const moved = e.lines.filter((l) => money(l.accountId)).reduce((n, l) => n + l.debit - l.credit, 0);
    if (moved > 0) m.cashIn += moved;
    else m.cashOut -= moved;
  }

  const costs = accounts
    .filter((a) => a.type === "COGS" || a.type === "EXPENSE")
    .map((a) => ({ id: a.id, name: a.name, amount: balanceOf(thisYear, a) }))
    .filter((x) => x.amount > 0)
    .sort((x, y) => y.amount - x.amount);

  const names = new Map(accounts.map((a) => [a.id, a.name]));
  return {
    today,
    fiscalYear: `FY ${startYear}–${String(startYear + 1).slice(2)}`,
    receivables: { total: receivables.reduce((x, y) => x + y, 0), buckets: receivables },
    payables: { total: payables.reduce((x, y) => x + y, 0), buckets: payables },
    refundsDue,
    toCollect: b.invoices.filter((o) => o.status === "DELIVERED" && invoiceState(o, today).balance > 0).length,
    banks: accounts.filter((a) => a.isMoney && (a.active || balanceOf(all, a) !== 0)).map((a) => ({ id: a.id, name: a.name, balance: balanceOf(all, a) })),
    cash: { opening: moneyBalance(totals(entries, null, addDays(fy, -1))), closing: moneyBalance(all) },
    year: { income: sumType(thisYear, accounts, "INCOME"), expense: sumType(thisYear, accounts, "COGS", "EXPENSE"), profit: netProfit(thisYear, accounts) },
    month: { income: sumType(thisMonth, accounts, "INCOME"), expense: sumType(thisMonth, accounts, "COGS", "EXPENSE"), profit: netProfit(thisMonth, accounts) },
    months: months.map(({ key, ...m }) => ({ ...m, future: key > today.slice(0, 7) })),
    topCosts: costs.slice(0, 5),
    otherCosts: costs.slice(5).reduce((n, c) => n + c.amount, 0),
    recent: entries
      .filter((e) => e.date <= today)
      .slice(-8)
      .reverse()
      .map((e) => ({ date: e.date, kind: ENTRY_LABEL[e.kind], ref: e.ref, party: e.party || e.note, amount: e.lines.reduce((n, l) => n + l.debit, 0), into: names.get(e.lines[0].accountId) })),
  };
}

/** One account's entries with a running balance on its natural side. */
export function accountTransactions(b: Books, account: AccountRow, from: string | null, to: string | null) {
  const sign = debitNatured(account.type) ? 1 : -1;
  const names = new Map(b.accounts.map((a) => [a.id, a.name]));
  let running = from ? balanceOf(totals(b.entries, null, addDays(from, -1)), account) : 0;
  const opening = running;
  const rows = [];
  for (const e of b.entries) {
    if ((from && e.date < from) || (to && e.date > to)) continue;
    const mine = e.lines.filter((l) => l.accountId === account.id);
    if (!mine.length) continue;
    const debit = mine.reduce((n, l) => n + l.debit, 0);
    const credit = mine.reduce((n, l) => n + l.credit, 0);
    running += sign * (debit - credit);
    rows.push({
      date: e.date,
      kind: e.kind,
      label: ENTRY_LABEL[e.kind],
      ref: e.ref,
      party: e.party,
      note: e.note,
      sourceId: e.sourceId,
      against: [...new Set(e.lines.filter((l) => l.accountId !== account.id).map((l) => names.get(l.accountId)))].join(", "),
      debit,
      credit,
      balance: running,
    });
  }
  return { opening, closing: running, rows };
}

type Range = { from: string; to: string; accountId?: string | null };
const col = (key: string, label: string, kind: ReportColumn["kind"] = "text"): ReportColumn => ({ key, label, kind });
const row = (cells: ReportRow["cells"], extra: Partial<ReportRow> = {}): ReportRow => ({ kind: "row", cells, ...extra });
const head = (name: string): ReportRow => ({ kind: "head", cells: { name } });
const sub = (name: string, amount: number): ReportRow => ({ kind: "sub", cells: { name, amount } });
const total = (cells: ReportRow["cells"]): ReportRow => ({ kind: "total", cells });

export async function buildAccountingReport(name: ReportName, b: Books, r: Range): Promise<AccountingReport> {
  const meta = REPORT_LIST.find((x) => x.name === name)!;
  const base = { name, title: meta.title as string, from: meta.period ? r.from : null, to: r.to };
  const { accounts, entries } = b;
  const inRange = (e: Entry) => e.date >= r.from && e.date <= r.to;
  const section = (t: ReturnType<typeof totals>, label: string, ...types: AccountType[]): ReportRow[] => [
    head(label),
    ...accounts.filter((a) => types.includes(a.type) && balanceOf(t, a) !== 0).map((a) => row({ name: a.name, amount: balanceOf(t, a) }, { accountId: a.id })),
    sub(`Total ${label}`, sumType(t, accounts, ...types)),
  ];

  switch (name) {
    case "profit-loss": {
      const t = totals(entries, r.from, r.to);
      const income = sumType(t, accounts, "INCOME");
      return {
        ...base,
        columns: [col("name", "Account"), col("amount", "Amount", "money")],
        rows: [
          ...section(t, "Operating Income", "INCOME"),
          ...section(t, "Cost Of Goods Sold", "COGS"),
          total({ name: "Gross Profit", amount: income - sumType(t, accounts, "COGS") }),
          ...section(t, "Operating Expenses", "EXPENSE"),
          total({ name: "Net Profit", amount: netProfit(t, accounts) }),
        ],
      };
    }

    case "balance-sheet": {
      const t = totals(entries, null, r.to);
      const fy = fiscalYearStart(r.to);
      const past = netProfit(totals(entries, null, addDays(fy, -1)), accounts);
      const current = netProfit(totals(entries, fy, r.to), accounts);
      const assets = sumType(t, accounts, "ASSET");
      const liabilities = sumType(t, accounts, "LIABILITY");
      const equity = sumType(t, accounts, "EQUITY") + past + current;
      const eq = section(t, "Equity", "EQUITY").slice(0, -1);
      return {
        ...base,
        columns: [col("name", "Account"), col("amount", "Amount", "money")],
        rows: [
          ...section(t, "Assets", "ASSET"),
          ...section(t, "Liabilities", "LIABILITY"),
          ...eq,
          ...(past ? [row({ name: "Retained Earnings (Earlier Years)", amount: past })] : []),
          row({ name: "Current Year Earnings", amount: current }),
          sub("Total Equity", equity),
          total({ name: "Total Liabilities And Equity", amount: liabilities + equity }),
        ],
        warning: assets !== liabilities + equity ? "The two sides don't match. Please report this." : undefined,
      };
    }

    case "cash-flow": {
      const money = isMoneyOf(accounts);
      const label = (e: Entry) =>
        ({ invoice: "", receipt: "Received From Customers", membership: "Membership Payments", refund: "Refunds To Customers", expense: "Expenses Paid", bill: "", bill_payment: "Paid To Vendors", journal: "Journals", transfer: "Bank And Gateway Charges On Transfers" })[e.kind];
      const inn = new Map<string, number>();
      const out = new Map<string, number>();
      for (const e of entries.filter(inRange)) {
        const net = e.lines.filter((l) => money(l.accountId)).reduce((n, l) => n + l.debit - l.credit, 0);
        if (net > 0) inn.set(label(e), (inn.get(label(e)) ?? 0) + net);
        if (net < 0) out.set(label(e), (out.get(label(e)) ?? 0) - net);
      }
      const sum = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
      const bal = (to: string) => {
        const t = totals(entries, null, to);
        return accounts.filter((a) => a.isMoney).reduce((n, a) => n + balanceOf(t, a), 0);
      };
      return {
        ...base,
        columns: [col("name", "Particulars"), col("amount", "Amount", "money")],
        rows: [
          total({ name: "Opening Balance", amount: bal(addDays(r.from, -1)) }),
          head("Money In"),
          ...[...inn].map(([n, amount]) => row({ name: n, amount })),
          sub("Total Money In", sum(inn)),
          head("Money Out"),
          ...[...out].map(([n, amount]) => row({ name: n, amount })),
          sub("Total Money Out", sum(out)),
          sub("Net Change", sum(inn) - sum(out)),
          total({ name: "Closing Balance", amount: bal(r.to) }),
        ],
      };
    }

    case "receivables-aging":
    case "payables-aging": {
      // Always as of today: past balances would need every later payment undone.
      const sales = name === "receivables-aging";
      const open = sales
        ? b.invoices.map((o) => ({ who: o.customerName, key: normalizePhone(o.customerPhone) ?? o.customerPhone, due: o.dueDate, amount: invoiceState(o, b.today).balance }))
        : b.bills.map((x) => ({ who: x.vendor, key: x.vendorId, due: x.dueDate, amount: billState(x, b.today).balance }));
      const map = new Map<string, { name: string; v: number[] }>();
      for (const x of open.filter((x) => x.amount > 0)) {
        const cur = map.get(x.key) ?? { name: x.who, v: [0, 0, 0, 0, 0] };
        cur.v[ageBucket(x.due, b.today)] += x.amount;
        map.set(x.key, cur);
      }
      const cells = (label: string, v: number[]) => ({ name: label, ...Object.fromEntries(v.map((n, i) => [`b${i}`, n])), total: v.reduce((x, y) => x + y, 0) });
      const lines = [...map.values()].sort((x, y) => y.v.reduce((a, c) => a + c, 0) - x.v.reduce((a, c) => a + c, 0));
      return {
        ...base,
        to: b.today,
        columns: [col("name", sales ? "Customer" : "Vendor"), ...AGE_BUCKETS.map((x, i) => col(`b${i}`, x, "money")), col("total", "Total", "money")],
        rows: [...lines.map((l) => row(cells(l.name, l.v))), total(cells("Total", [0, 1, 2, 3, 4].map((i) => lines.reduce((n, l) => n + l.v[i], 0))))],
      };
    }

    case "sales-by-customer": {
      const map = new Map<string, { name: string; phone: string; count: number; amount: number }>();
      const add = (phone: string, who: string, amount: number) => {
        const key = normalizePhone(phone) ?? phone;
        const cur = map.get(key) ?? { name: who, phone, count: 0, amount: 0 };
        cur.count++;
        cur.amount += amount;
        map.set(key, cur);
      };
      for (const o of b.invoices) if (o.date >= r.from && o.date <= r.to && o.status !== "CANCELLED") add(o.customerPhone, o.customerName, o.total * 100);
      for (const c of b.charges) if (c.date >= r.from && c.date <= r.to) add(c.phone, c.customerName, c.amount * 100);
      const rows = [...map.values()].sort((x, y) => y.amount - x.amount);
      return {
        ...base,
        columns: [col("name", "Customer"), col("phone", "Phone"), col("count", "Invoices", "int"), col("amount", "Sales", "money")],
        rows: [...rows.map((x) => row(x)), total({ name: "Total", phone: "", count: rows.reduce((n, x) => n + x.count, 0), amount: rows.reduce((n, x) => n + x.amount, 0) })],
        note: "Invoice totals including delivery and GST, before refunds.",
      };
    }

    case "sales-by-item": {
      const ids = b.invoices.filter((o) => o.date >= r.from && o.date <= r.to && o.status !== "CANCELLED").map((o) => o.id);
      const items = ids.length ? await prisma.orderItem.findMany({ where: { orderId: { in: ids } }, select: { name: true, qty: true, price: true } }) : [];
      const map = new Map<string, { name: string; qty: number; amount: number }>();
      for (const i of items) {
        const cur = map.get(i.name) ?? { name: i.name, qty: 0, amount: 0 };
        cur.qty += i.qty;
        cur.amount += i.qty * i.price * 100;
        map.set(i.name, cur);
      }
      const rows = [...map.values()].sort((x, y) => y.amount - x.amount);
      return {
        ...base,
        columns: [col("name", "Item"), col("qty", "Quantity", "int"), col("avg", "Average Price", "money"), col("amount", "Sales", "money")],
        rows: [...rows.map((x) => row({ ...x, avg: Math.round(x.amount / x.qty) })), total({ name: "Total", qty: rows.reduce((n, x) => n + x.qty, 0), avg: null, amount: rows.reduce((n, x) => n + x.amount, 0) })],
        note: "Dish prices before coupons, member discounts and delivery.",
      };
    }

    case "expenses-by-category": {
      const t = totals(entries, r.from, r.to);
      const rows = accounts
        .filter((a) => a.type === "COGS" || a.type === "EXPENSE")
        .map((a) => ({ a, amount: balanceOf(t, a) }))
        .filter((x) => x.amount !== 0)
        .sort((x, y) => y.amount - x.amount);
      const sum = rows.reduce((n, x) => n + x.amount, 0);
      const share = (n: number) => (sum ? `${((n / sum) * 100).toFixed(1)}%` : "");
      return {
        ...base,
        columns: [col("name", "Category"), col("share", "Share"), col("amount", "Amount", "money")],
        rows: [...rows.map((x) => row({ name: x.a.name, share: share(x.amount), amount: x.amount }, { accountId: x.a.id })), total({ name: "Total", share: "", amount: sum })],
      };
    }

    case "expenses-by-vendor": {
      const map = new Map<string, { name: string; count: number; amount: number }>();
      const add = (key: string, who: string, amount: number) => {
        const cur = map.get(key) ?? { name: who, count: 0, amount: 0 };
        cur.count++;
        cur.amount += amount;
        map.set(key, cur);
      };
      for (const e of b.expenses) if (e.date >= r.from && e.date <= r.to) add(e.vendorId ?? "", e.vendor || "No Vendor", e.amount);
      for (const x of b.bills) if (x.date >= r.from && x.date <= r.to) add(x.vendorId, x.vendor, x.total);
      const rows = [...map.values()].sort((x, y) => y.amount - x.amount);
      return {
        ...base,
        columns: [col("name", "Vendor"), col("count", "Bills And Expenses", "int"), col("amount", "Amount", "money")],
        rows: [...rows.map((x) => row(x)), total({ name: "Total", count: rows.reduce((n, x) => n + x.count, 0), amount: rows.reduce((n, x) => n + x.amount, 0) })],
      };
    }

    case "gst-summary": {
      const gst = b.settings.gst;
      const cols = [col("name", "Particulars"), col("taxable", "Taxable Value", "money"), col("cgst", "CGST", "money"), col("sgst", "SGST", "money"), col("tax", "Total GST", "money")];
      const line = (label: string, gross: number, tax: number) => {
        const half = Math.round(tax / 2);
        return { name: label, taxable: gross - tax, cgst: half, sgst: tax - half, tax };
      };
      const acc = { sales: [0, 0], members: [0, 0], refunds: [0, 0], bought: [0, 0] };
      const add = (k: keyof typeof acc, gross: number, tax: number) => {
        if (!tax) return;
        acc[k][0] += gross;
        acc[k][1] += tax;
      };
      for (const o of b.invoices) {
        if (o.status === "CANCELLED") continue;
        if (o.date >= r.from && o.date <= r.to) add("sales", o.total * 100, gstInside(o.total * 100, o.date, gst));
        const back = o.paymentStatus === "REFUNDED" ? (o.refundAmount ?? 0) * 100 : 0;
        const when = o.refundDate ?? o.date;
        if (back && when >= r.from && when <= r.to) add("refunds", back, gstInside(back, o.date, gst));
      }
      for (const c of b.charges) if (c.date >= r.from && c.date <= r.to) add("members", c.amount * 100, gstInside(c.amount * 100, c.date, gst));
      for (const e of b.expenses) if (e.taxClaimed && e.date >= r.from && e.date <= r.to) add("bought", e.amount, e.taxAmount);
      for (const x of b.bills) if (x.taxClaimed && x.date >= r.from && x.date <= r.to) add("bought", x.total, x.taxAmount);
      const out: [number, number] = [acc.sales[0] + acc.members[0] - acc.refunds[0], acc.sales[1] + acc.members[1] - acc.refunds[1]];
      const net = out[1] - acc.bought[1];
      const half = Math.round(net / 2);
      return {
        ...base,
        columns: cols,
        rows: [
          head("GST Collected"),
          row(line("Food And Delivery Sales", acc.sales[0], acc.sales[1])),
          row(line("Memberships", acc.members[0], acc.members[1])),
          row(line("Less: Refunds", -acc.refunds[0], -acc.refunds[1])),
          { kind: "sub", cells: line("Total GST Collected", ...out) },
          head("Input Credit"),
          row(line("Bills And Expenses", acc.bought[0], acc.bought[1])),
          total({ name: "Net GST Payable", taxable: null, cgst: half, sgst: net - half, tax: net }),
        ],
        note: gst.registered ? `Prices include ${gst.rate}% GST on invoices dated from ${gst.from}. Every sale is counted as within Kerala (CGST + SGST). Check with your accountant before filing.` : "GST is switched off in Accounting → Settings, so no tax is worked out.",
      };
    }

    case "trial-balance": {
      const t = totals(entries, null, r.to);
      const rows = accounts
        .map((a) => ({ a, net: (t.get(a.id)?.debit ?? 0) - (t.get(a.id)?.credit ?? 0) }))
        .filter((x) => x.net !== 0)
        .map((x) => row({ code: x.a.code, name: x.a.name, debit: Math.max(0, x.net), credit: Math.max(0, -x.net) }, { accountId: x.a.id }));
      const d = rows.reduce((n, x) => n + Number(x.cells.debit), 0);
      const c = rows.reduce((n, x) => n + Number(x.cells.credit), 0);
      return { ...base, columns: [col("code", "Code"), col("name", "Account"), col("debit", "Debit", "money"), col("credit", "Credit", "money")], rows: [...rows, total({ code: "", name: "Total", debit: d, credit: c })], warning: d !== c ? "Debits and credits don't match. Please report this." : undefined };
    }

    case "general-ledger": {
      const open = totals(entries, null, addDays(r.from, -1));
      const move = totals(entries, r.from, r.to);
      const rows = accounts
        .map((a) => ({ a, opening: balanceOf(open, a), debit: move.get(a.id)?.debit ?? 0, credit: move.get(a.id)?.credit ?? 0 }))
        .filter((x) => x.opening || x.debit || x.credit)
        .map((x) => row({ code: x.a.code, name: x.a.name, opening: x.opening, debit: x.debit, credit: x.credit, closing: x.opening + (debitNatured(x.a.type) ? 1 : -1) * (x.debit - x.credit) }, { accountId: x.a.id }));
      const s = (k: string) => rows.reduce((n, x) => n + Number(x.cells[k]), 0);
      return {
        ...base,
        columns: [col("code", "Code"), col("name", "Account"), col("opening", "Opening", "money"), col("debit", "Debit", "money"), col("credit", "Credit", "money"), col("closing", "Closing", "money")],
        rows: [...rows, total({ code: "", name: "Total", opening: null, debit: s("debit"), credit: s("credit"), closing: null })],
      };
    }

    case "journal-report": {
      const names = new Map(accounts.map((a) => [a.id, a.name]));
      const list = entries.filter(inRange);
      const shown = list.slice(-1000);
      const all = shown.flatMap((e) => [
        { kind: "head" as const, cells: { name: `${longDate(e.date)} · ${ENTRY_LABEL[e.kind]} ${e.ref}${e.party ? ` · ${e.party}` : ""}` } },
        ...e.lines.map((l) => row({ name: names.get(l.accountId) ?? "", debit: l.debit || null, credit: l.credit || null }, { accountId: l.accountId })),
      ]);
      const s = (k: "debit" | "credit") => shown.reduce((n, e) => n + e.lines.reduce((x, l) => x + l[k], 0), 0);
      return {
        ...base,
        columns: [col("name", "Account"), col("debit", "Debit", "money"), col("credit", "Credit", "money")],
        rows: [...all, total({ name: "Total", debit: s("debit"), credit: s("credit") })],
        note: list.length > shown.length ? `Showing the latest ${shown.length} of ${list.length} entries. Choose a shorter period to see the rest.` : undefined,
      };
    }

    case "account-transactions": {
      const a = accounts.find((x) => x.id === r.accountId) ?? accounts[0];
      if (!a) throw new AccountingError("Account not found.", 404);
      const t = accountTransactions(b, a, r.from, r.to);
      return {
        ...base,
        title: `Account Transactions: ${a.name}`,
        columns: [col("date", "Date", "date"), col("type", "Type"), col("ref", "Reference"), col("party", "Name"), col("against", "Other Account"), col("debit", "Debit", "money"), col("credit", "Credit", "money"), col("balance", "Balance", "money")],
        rows: [
          { kind: "sub", cells: { date: null, type: "Opening Balance", balance: t.opening } },
          ...t.rows.map((x) => row({ date: x.date, type: x.label, ref: x.ref, party: x.party || x.note, against: x.against, debit: x.debit || null, credit: x.credit || null, balance: x.balance }, ["invoice", "receipt", "refund"].includes(x.kind) ? { orderId: x.sourceId } : {})),
          total({ date: null, type: "Closing Balance", debit: t.rows.reduce((n, x) => n + x.debit, 0), credit: t.rows.reduce((n, x) => n + x.credit, 0), balance: t.closing }),
        ],
      };
    }
  }
}
