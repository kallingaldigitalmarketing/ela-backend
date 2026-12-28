import "server-only";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db";
import { actorFrom, type AuditActor } from "../audit";
import { getSession } from "../auth";
import { dateKeyFromDb, istDateKey } from "../delivery";

export class AccountingError extends Error {
  constructor(
    message: string,
    public httpStatus = 400,
  ) {
    super(message);
    this.name = "AccountingError";
  }
}

type Ctx<P> = { req: Request; params: P; actor: AuditActor; query: URLSearchParams };

/** Wraps an accounting endpoint: admins only, and readable errors. */
export function adminRoute<P = Record<string, never>>(fn: (c: Ctx<P>) => Promise<unknown>, status = 200) {
  return async (req: Request, { params }: { params: Promise<P> }) => {
    const s = await getSession();
    if (s?.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    try {
      return NextResponse.json(await fn({ req, params: await params, actor: actorFrom(s), query: new URL(req.url).searchParams }), { status });
    } catch (e) {
      if (e instanceof AccountingError) return NextResponse.json({ error: e.message }, { status: e.httpStatus });
      if (e instanceof Prisma.PrismaClientKnownRequestError) {
        if (e.code === "P2025") return NextResponse.json({ error: "Not found — it may have been deleted." }, { status: 404 });
        if (e.code === "P2003") return NextResponse.json({ error: "Something chosen here no longer exists. Refresh and try again." }, { status: 409 });
        if (e.code === "P2002") return NextResponse.json({ error: "That already exists." }, { status: 409 });
      }
      throw e;
    }
  };
}

export async function readBody<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new AccountingError(i?.message && i.message !== "Required" && !i.message.startsWith("Invalid") && !i.message.startsWith("Expected") ? i.message : `Please check ${i?.path.join(" ") || "the details"}.`);
  }
  return parsed.data;
}

/** Rupees typed by a person → paise. Up to ₹1 crore, two decimals. */
const rupees = (min: number, msg: string) =>
  z
    .number({ invalid_type_error: msg, required_error: msg })
    .finite()
    .min(min, msg)
    .max(10_000_000, "Amounts can be up to ₹1 crore.")
    .transform((n) => Math.round(n * 100));
export const money = rupees(0.01, "Enter an amount above zero.");
export const moneyOrZero = rupees(0, "Amounts can't be negative.");
export const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.")
  .refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d, "Choose a valid date.");
export const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((s) => s || null);
export const receiptUrl = z
  .string()
  .regex(/^\/api\/media\/[a-z0-9]+$/i, "Attach the file again.")
  .nullish()
  .transform((s) => s || null);

export async function lockDate(): Promise<string | null> {
  const s = await prisma.accountingSetting.findUnique({ where: { id: 1 }, select: { lockDate: true } });
  return s?.lockDate ? dateKeyFromDb(s.lockDate) : null;
}

const human = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

/** Refuses any change dated inside a closed period. */
export async function assertOpen(...dates: string[]) {
  const lock = await lockDate();
  if (lock && dates.some((d) => d <= lock)) throw new AccountingError(`The books are locked up to ${human(lock)}. Change the lock date in Accounting → Settings first.`, 409);
}

export function assertNotFuture(date: string) {
  if (date > istDateKey()) throw new AccountingError("The date can't be in the future.");
}

/** The account must exist, be in use, and be of the right sort. */
export async function assertAccount(id: string, need: "money" | "cost" | "any") {
  const a = await prisma.account.findUnique({ where: { id } });
  if (!a || !a.active) throw new AccountingError("Choose an account that is in use.");
  if (need === "money" && !a.isMoney) throw new AccountingError(`"${a.name}" isn't a cash or bank account.`);
  if (need === "cost" && (a.isMoney || a.type === "INCOME" || a.key === "payable" || a.key === "receivable")) throw new AccountingError(`"${a.name}" can't be used for an expense.`);
  return a;
}

export async function nextNumber(tx: Prisma.TransactionClient, name: string, prefix: string) {
  const c = await tx.counter.upsert({ where: { name }, update: { value: { increment: 1 } }, create: { name, value: 1 } });
  return `${prefix}-${String(c.value).padStart(5, "0")}`;
}

export const rs = (paise: number) => "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });
