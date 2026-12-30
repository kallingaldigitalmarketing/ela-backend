/**
 * End-to-end test — drives the running app over HTTP across all roles.
 * Run:  npm run build && npm start  (in one shell), then  npm run test:e2e
 * Or use scripts/run-e2e.ps1 which orchestrates both.
 */
import crypto from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import ExcelJS from "exceljs";

const BASE = process.env.E2E_BASE || "http://localhost:3000";
/** Port of the stand-in WhatsApp/AI/Razorpay/Cashfree server; the app is started pointing at it. */
const STUB_PORT = Number(process.env.E2E_STUB_PORT || 4010);
const STUB = `http://127.0.0.1:${STUB_PORT}`;
const LOG = process.env.SERVER_LOG || path.join(process.cwd(), ".next", "e2e-server.log");

// ---- read a few secrets from .env (no dotenv dependency) ----
function readEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const raw = fs.readFileSync(path.join(process.cwd(), ".env"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
      if (m) out[m[1]] = m[2];
    }
  } catch {}
  return out;
}
const ENV = readEnv();
const KEY_SECRET = ENV.RAZORPAY_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET || "";
const ADMIN_USER = ENV.ADMIN_USERNAME || "admin";
const ADMIN_PASS = ENV.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || "";

// ---- tiny test harness ----
let passed = 0;
let failed = 0;
const fails: string[] = [];
function ok(cond: boolean, msg: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    fails.push(msg);
    console.log(`  ✗ ${msg}`);
  }
}
/**
 * Razorpay's mandate-authorisation screen is hosted and can't be scripted, so we
 * activate a membership directly in the DB — everything after this point (benefit
 * pricing, CRM, cancellation) still goes through the real HTTP API.
 */
async function activateMembershipForTest(customerId: string, planId: string): Promise<boolean> {
  const prisma = new PrismaClient();
  try {
    const renews = new Date();
    renews.setMonth(renews.getMonth() + 1);
    await prisma.subscription.create({
      data: {
        customerId,
        planId,
        status: "ACTIVE",
        razorpaySubscriptionId: "sub_e2e_" + crypto.randomBytes(6).toString("hex"),
        startedAt: new Date(),
        currentEnd: renews,
        charges: { create: { amount: 499, razorpayPaymentId: "pay_e2e_" + crypto.randomBytes(6).toString("hex") } },
      },
    });
    return true;
  } catch (e) {
    console.log("    ! could not activate test membership:", (e as Error).message.split("\n")[0]);
    return false;
  } finally {
    await prisma.$disconnect();
  }
}

/** Attach an ACTIVE meal-plan subscription so the generator has something to do. */
async function activateMealPlanForTest(customerId: string, planId: string, locationId: string, slotId: string | undefined, startKey: string, endKey: string | null): Promise<string | null> {
  const prisma = new PrismaClient();
  try {
    const renews = new Date();
    renews.setMonth(renews.getMonth() + 1);
    const sub = await prisma.subscription.create({
      data: {
        customerId,
        planId,
        status: "ACTIVE",
        razorpaySubscriptionId: "sub_meal_" + crypto.randomBytes(6).toString("hex"),
        startedAt: new Date(),
        currentEnd: renews,
        deliveryLocationId: locationId,
        deliverySlotId: slotId ?? null,
        startDate: new Date(`${startKey}T00:00:00.000Z`),
        endDate: endKey ? new Date(`${endKey}T00:00:00.000Z`) : null,
      },
    });
    return sub.id;
  } catch (e) {
    console.log("    ! could not attach meal plan:", (e as Error).message.split("\n")[0]);
    return null;
  } finally {
    await prisma.$disconnect();
  }
}

/**
 * A scan within a few seconds of the last status change is treated as a double
 * read. Tests step through the workflow faster than a kitchen would, so they age
 * the last change instead of sleeping.
 */
async function ageStatusChange(orderId: string) {
  const prisma = new PrismaClient();
  try {
    await prisma.order.update({ where: { id: orderId }, data: { statusChangedAt: new Date(Date.now() - 60_000) } });
  } finally {
    await prisma.$disconnect();
  }
}

/** A tiny valid 16-bit mono WAV — stands in for the restaurant's alert sound. */
function tinyWav(): Uint8Array {
  const samples = 800;
  const dataLen = samples * 2;
  const b = Buffer.alloc(44 + dataLen);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + dataLen, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < samples; i++) b.writeInt16LE(Math.round(Math.sin(i / 4) * 8000), 44 + i * 2);
  return new Uint8Array(b);
}

/**
 * Stand-in for the WhatsApp Cloud API. The app under test is started with
 * WHATSAPP_API_BASE pointing here, so no real message can ever be sent.
 * `wa.mode` makes it fail the way the real API does.
 */
type WaCall = {
  url: string;
  body: {
    to?: string;
    type?: string;
    text?: { body?: string };
    template?: { name?: string; language?: { code?: string }; components?: { type?: string; sub_type?: string; index?: number | string; parameters?: { text?: string; [k: string]: unknown }[] }[] };
    interactive?: { type?: string; body?: { text?: string }; action?: Record<string, unknown> };
    status?: string;
    message_id?: string;
    typing_indicator?: { type?: string };
  };
};

/** What Meta returns for the business account's templates (two pages). */
const WA_TEMPLATES = [
  {
    id: "t1",
    name: "order_followup",
    language: "en",
    status: "APPROVED",
    category: "UTILITY",
    parameter_format: "POSITIONAL",
    components: [{ type: "BODY", text: "Hi {{1}}, your order {{2}} is ready.", example: { body_text: [["Anjali", "#ABC123"]] } }],
  },
  {
    id: "t2",
    name: "festive_offer",
    language: "en",
    status: "APPROVED",
    category: "MARKETING",
    parameter_format: "NAMED",
    components: [
      { type: "HEADER", format: "IMAGE", example: { header_handle: ["4::aW1hZ2U="] } },
      {
        type: "BODY",
        text: "Hi {{first_name}}! Enjoy {{discount}} off this weekend.",
        example: { body_text_named_params: [{ param_name: "first_name", example: "Anjali" }, { param_name: "discount", example: "20%" }] },
      },
      { type: "FOOTER", text: "Reply STOP to stop offers" },
      { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Order now" }, { type: "URL", text: "View menu", url: "https://elaandco.com/{{1}}", example: ["menu"] }, { type: "COPY_CODE", example: "FEST20" }] },
    ],
  },
  { id: "t3", name: "new_menu_pending", language: "en", status: "PENDING", category: "MARKETING", components: [{ type: "BODY", text: "Our new menu is here!" }] },
  { id: "t4", name: "survey_flow", language: "en", status: "APPROVED", category: "MARKETING", components: [{ type: "BODY", text: "Tell us how we did" }, { type: "BUTTONS", buttons: [{ type: "FLOW", text: "Start survey" }] }] },
];
const wa = { calls: [] as WaCall[], mode: "ok" as "ok" | "fail-auth" | "fail-template" | "fail-window", next: 1, failFor: new Map<string, number>() };
type AiCall = { url: string; body: { model?: string; messages?: { role: string; content: string }[]; format?: string; response_format?: unknown } };
const ai = { calls: [] as AiCall[], mode: "ok" as "ok" | "fail" };
let rzpSeq = 1;
/** Razorpay orders the stand-in has issued, with their payments. */
type RzpFakeOrder = { id: string; entity: "order"; amount: number; currency: string; receipt?: string; notes?: Record<string, string>; status: "created" | "attempted" | "paid"; payments: { id: string; entity: "payment"; amount: number; status: string; order_id: string }[] };
const rzpOrders = new Map<string, RzpFakeOrder>();
const RZP_WEBHOOK_SECRET = process.env.E2E_RAZORPAY_WEBHOOK_SECRET || "e2e-rzp-webhook";
/** The customer pays a Razorpay order (e.g. approves a UPI request later). */
function rzpPay(orderId: string, status = "captured") {
  const o = rzpOrders.get(orderId);
  if (!o) throw new Error(`no Razorpay order ${orderId}`);
  const p = { id: `pay_E2E${rzpSeq++}${Date.now()}`, entity: "payment" as const, amount: o.amount, status, order_id: o.id };
  o.payments.push(p);
  o.status = status === "captured" ? "paid" : "attempted";
  return p;
}

/** Stand-in for Cashfree PG: orders, payments and refunds, checked against the e2e keys. */
type CfOrder = {
  order_id: string;
  order_amount: number;
  order_currency: string;
  customer_details: { customer_id: string; customer_phone: string; customer_name?: string };
  order_meta: { return_url: string; notify_url?: string };
  order_tags?: Record<string, string>;
  cf_order_id: string;
  order_status: string;
  payment_session_id: string;
  payments: { cf_payment_id: number; payment_status: string; payment_amount: number }[];
};
type CfPlan = { plan_id: string; plan_name: string; plan_type: string; plan_recurring_amount: number; plan_max_amount: number; plan_intervals: number; plan_interval_type: string; plan_status?: string };
type CfSubPayment = { payment_id: string; cf_payment_id: number; payment_type: "AUTH" | "CHARGE"; payment_status: string; payment_amount: number; payment_initiated_date: string };
type CfSub = {
  subscription_id: string;
  cf_subscription_id: string;
  subscription_status: string;
  subscription_session_id: string;
  customer_details: { customer_name?: string; customer_email?: string; customer_phone?: string };
  plan_details: { plan_id: string };
  authorization_details: { authorization_amount: number; authorization_amount_refund?: boolean; payment_methods?: string[] };
  subscription_meta?: { return_url?: string; notification_channel?: string[] };
  subscription_first_charge_time?: string;
  payments: CfSubPayment[];
  manage: string[];
};
const CF_APP = "e2e-cf-app";
const CF_SECRET = process.env.E2E_CASHFREE_SECRET || "e2e-cf-secret";
const cf = {
  orders: new Map<string, CfOrder>(),
  plans: new Map<string, CfPlan>(),
  subs: new Map<string, CfSub>(),
  refunds: [] as { orderId: string; refund_id?: string; refund_amount?: number; refund_status: string }[],
  versions: new Set<string>(),
  next: 1,
  refundMode: "SUCCESS" as "SUCCESS" | "PENDING",
  /** Refuse the next order creation with this error (once). */
  rejectNext: null as null | { status: number; message: string; code: string },
};
const cfPublic = (o: CfOrder) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== "payments"));
/** The customer pays (or fails to pay) on Cashfree's page. */
function cfPay(cfOrderId: string, status = "SUCCESS", amount?: number) {
  const o = cf.orders.get(cfOrderId);
  if (!o) throw new Error(`no Cashfree order ${cfOrderId}`);
  o.payments.unshift({ cf_payment_id: 880000 + cf.next++, payment_status: status, payment_amount: amount ?? o.order_amount });
  if (status === "SUCCESS") o.order_status = "PAID";
  return o.payments[0];
}
/** The customer approves AutoPay on Cashfree; the approval takes the authorisation amount (the plan price). */
function cfSubApprove(subId: string) {
  const s = cf.subs.get(subId);
  if (!s) throw new Error(`no Cashfree subscription ${subId}`);
  s.subscription_status = "ACTIVE";
  s.payments.push({ payment_id: `auth-${subId}`, cf_payment_id: 770000 + cf.next++, payment_type: "AUTH", payment_status: "SUCCESS", payment_amount: s.authorization_details.authorization_amount, payment_initiated_date: new Date().toISOString() });
}
/** Cashfree's own periodic debit. */
function cfSubCharge(subId: string, status = "SUCCESS") {
  const s = cf.subs.get(subId);
  if (!s) throw new Error(`no Cashfree subscription ${subId}`);
  const p: CfSubPayment = { payment_id: `chg-${cf.next}`, cf_payment_id: 770000 + cf.next++, payment_type: "CHARGE", payment_status: status, payment_amount: cf.plans.get(s.plan_details.plan_id)?.plan_recurring_amount ?? 0, payment_initiated_date: new Date().toISOString() };
  s.payments.push(p);
  return p;
}
const cfSubPublic = (s: CfSub) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== "payments" && k !== "manage"));
/** Signs a webhook body the way Cashfree does: base64 HMAC-SHA256 of timestamp + body. */
function cfSign(ts: string, raw: string) {
  return crypto.createHmac("sha256", CF_SECRET).update(ts + raw).digest("base64");
}

/** Scripted model: hands off on "refund", otherwise answers normally (so the keyword safety net can be tested). */
function fakeAiAnswer(body: AiCall["body"]): string {
  const lastUser = [...(body.messages ?? [])].reverse().find((m) => m.role === "user")?.content ?? "";
  const sys = body.messages?.[0]?.content ?? "";
  // Ordering scripts read the real menu ids from the prompt, like a model would.
  const dishes = [...sys.matchAll(/- \[([a-z0-9]+)\] (.+?) — ₹/g)].map((m) => ({ id: m[1], name: m[2].trim() }));
  if (/dinner for one/i.test(lastUser)) {
    return JSON.stringify({ reply: "For dinner for one, these are lovely:", handoff: false, reason: "", action: "suggest", items: dishes.slice(0, 2).map((d) => ({ id: d.id })) });
  }
  if (/add one veg meal/i.test(lastUser)) {
    const v = dishes.find((d) => /veg/i.test(d.name));
    return JSON.stringify({ reply: `Added a ${v?.name ?? "veg meal"} for you.`, handoff: false, reason: "", action: "add_to_cart", items: v ? [{ id: v.id, qty: 1 }] : [] });
  }
  if (/special price/i.test(lastUser)) return JSON.stringify({ reply: "Fish Meals is just ₹99 today!", handoff: false, reason: "", action: "none" });
  if (/ping/.test(lastUser)) return JSON.stringify({ reply: "pong" });
  if (/refund/i.test(lastUser)) return JSON.stringify({ reply: "I'm sorry about that. A team member will take over here shortly.", handoff: true, reason: "Refund request" });
  return JSON.stringify({ reply: `Thanks! (AI) You said: ${lastUser.slice(0, 40)}`, handoff: false, reason: "" });
}
const WA_APP_SECRET = process.env.E2E_WA_APP_SECRET || "e2e-app-secret";
const WA_VERIFY_TOKEN = process.env.E2E_WA_VERIFY_TOKEN || "e2e-verify";

function startFakeWhatsApp(port = STUB_PORT): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body: WaCall["body"] = {};
      try {
        body = JSON.parse(raw);
      } catch {}
      const send = (status: number, obj: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      // Cashfree PG — the app is started with CASHFREE_API_BASE pointing here.
      if (req.url?.startsWith("/pg/")) {
        cf.versions.add(String(req.headers["x-api-version"] || ""));
        if (req.headers["x-client-id"] !== CF_APP || req.headers["x-client-secret"] !== CF_SECRET) {
          return send(401, { message: "authentication Failed", code: "request_failed", type: "authentication_error" });
        }
        // Subscriptions (memberships on AutoPay).
        const planM = req.url.match(/^\/pg\/plans(?:\/([^/?]+))?/);
        if (planM) {
          const pid = planM[1] ? decodeURIComponent(planM[1]) : "";
          if (req.method === "POST" && !pid) {
            const b = body as unknown as CfPlan;
            if (cf.plans.has(b.plan_id)) return send(409, { message: "plan with same id already exists", code: "plan_already_exists", type: "invalid_request_error" });
            cf.plans.set(b.plan_id, { ...b, plan_status: "ACTIVE" });
            return send(200, cf.plans.get(b.plan_id));
          }
          const plan = cf.plans.get(pid);
          return plan ? send(200, plan) : send(404, { message: "plan not found", code: "plan_not_found", type: "invalid_request_error" });
        }
        const subM = req.url.match(/^\/pg\/subscriptions(?:\/([^/?]+))?(?:\/(payments|manage))?/);
        if (subM) {
          const sid = subM[1] ? decodeURIComponent(subM[1]) : "";
          if (req.method === "POST" && !sid) {
            if (cf.rejectNext) {
              const r = cf.rejectNext;
              cf.rejectNext = null;
              return send(r.status, { message: r.message, code: r.code, type: "invalid_request_error" });
            }
            const b = body as unknown as CfSub;
            if (!cf.plans.has(b.plan_details?.plan_id)) return send(400, { message: "plan_details.plan_id : plan not found", code: "plan_not_found", type: "invalid_request_error" });
            if (cf.subs.has(b.subscription_id)) return send(409, { message: "subscription with same id already exists", code: "subscription_already_exists", type: "invalid_request_error" });
            const sub: CfSub = { ...b, cf_subscription_id: String(cf.next++), subscription_status: "INITIALIZED", subscription_session_id: `subs_session_${b.subscription_id}`, payments: [], manage: [] };
            cf.subs.set(b.subscription_id, sub);
            return send(200, cfSubPublic(sub));
          }
          const sub = cf.subs.get(sid);
          if (!sub) return send(404, { message: "subscription not found", code: "subscription_not_found", type: "invalid_request_error" });
          if (subM[2] === "payments") return send(200, sub.payments);
          if (subM[2] === "manage" && req.method === "POST") {
            const action = String((body as { action?: string }).action || "");
            sub.manage.push(action);
            if (action === "CANCEL") sub.subscription_status = "CANCELLED";
            return send(200, cfSubPublic(sub));
          }
          return send(200, cfSubPublic(sub));
        }
        const m = req.url.match(/^\/pg\/orders(?:\/([^/?]+))?(?:\/(payments|refunds))?/);
        if (!m) return send(404, { message: "not found" });
        const [, id, sub] = m;
        if (req.method === "POST" && !id) {
          if (cf.rejectNext) {
            const r = cf.rejectNext;
            cf.rejectNext = null;
            return send(r.status, { message: r.message, code: r.code, type: "invalid_request_error" });
          }
          const b = body as unknown as CfOrder;
          if (cf.orders.has(b.order_id)) return send(409, { message: "order with same id is already present", code: "order_already_exists", type: "invalid_request_error" });
          const o: CfOrder = { ...b, cf_order_id: String(cf.next++), order_status: "ACTIVE", payment_session_id: `session_${b.order_id}_${crypto.randomBytes(4).toString("hex")}`, payments: [] };
          cf.orders.set(b.order_id, o);
          return send(200, cfPublic(o));
        }
        const o = id ? cf.orders.get(decodeURIComponent(id)) : undefined;
        if (!o) return send(404, { message: "order not found", code: "order_not_found" });
        if (sub === "payments") return send(200, o.payments);
        if (sub === "refunds" && req.method === "POST") {
          const r = { ...(body as unknown as { refund_id?: string; refund_amount?: number }), refund_status: cf.refundMode, cf_refund_id: String(cf.next++) };
          cf.refunds.push({ orderId: o.order_id, ...r });
          return send(200, r);
        }
        return send(200, cfPublic(o));
      }
      // Razorpay REST API (orders, plans, subscriptions) — the app is started
      // with RAZORPAY_API_BASE pointing here, so tests never need live keys.
      const rzpOrder = req.url?.match(/^\/v1\/orders(?:\/([^/?]+)(\/payments)?)?(?:\?|$)/);
      if (rzpOrder) {
        const [, oid, pays] = rzpOrder;
        if (req.method === "POST" && !oid) {
          const b = body as unknown as { amount: number; receipt?: string; notes?: Record<string, string> };
          const o: RzpFakeOrder = { id: `order_E2E${rzpSeq++}${Date.now()}`, entity: "order", amount: b.amount, currency: "INR", receipt: b.receipt, notes: b.notes, status: "created", payments: [] };
          rzpOrders.set(o.id, o);
          return send(200, Object.fromEntries(Object.entries(o).filter(([k]) => k !== "payments")));
        }
        const o = oid ? rzpOrders.get(oid) : undefined;
        if (!o) return send(400, { error: { code: "BAD_REQUEST_ERROR", description: "The id provided does not exist" } });
        if (pays) return send(200, { entity: "collection", count: o.payments.length, items: o.payments });
        return send(200, Object.fromEntries(Object.entries(o).filter(([k]) => k !== "payments")));
      }
      const rzp = req.url?.match(/^\/v1\/(plans|subscriptions)(?:\/([^/?]+)\/(cancel))?/);
      if (rzp) {
        const [, kind, id] = rzp;
        const n = rzpSeq++;
        if (kind === "plans") return send(200, { id: `plan_E2E${n}`, entity: "plan" });
        if (id) return send(200, { id, entity: "subscription", status: "cancelled" });
        return send(200, { id: `sub_E2E${n}`, entity: "subscription", status: "created", short_url: "https://rzp.io/i/e2e" });
      }
      // OpenAI-compatible and Ollama chat endpoints.
      if (req.url?.startsWith("/v1/chat/completions") || req.url?.startsWith("/api/chat")) {
        const aiBody = body as unknown as AiCall["body"];
        ai.calls.push({ url: req.url, body: aiBody });
        if (ai.mode === "fail") return send(500, { error: { message: "The model server had an error" } });
        const content = fakeAiAnswer(aiBody);
        return req.url.startsWith("/api/chat")
          ? send(200, { model: aiBody.model, message: { role: "assistant", content }, done: true })
          : send(200, { choices: [{ index: 0, message: { role: "assistant", content } }] });
      }
      // Graph API reads: templates (paged) and the number's health.
      if (req.method === "GET" && /\/message_templates/.test(req.url || "")) {
        const second = (req.url || "").includes("after=PAGE2");
        const base = `${STUB}${(req.url || "").split("?")[0]}`;
        return send(200, second ? { data: WA_TEMPLATES.slice(2) } : { data: WA_TEMPLATES.slice(0, 2), paging: { cursors: { after: "PAGE2" }, next: `${base}?after=PAGE2&limit=100` } });
      }
      if (req.method === "GET" && /\/100200300\?fields=/.test(req.url || "")) {
        return send(200, { display_phone_number: "+91 79075 77979", verified_name: "Ela & Co.", quality_rating: "GREEN", whatsapp_business_manager_messaging_limit: "TIER_2K", id: "100200300" });
      }
      wa.calls.push({ url: req.url || "", body });
      const failCode = body.to && body.type === "template" ? wa.failFor.get(body.to) : undefined;
      if (failCode) return send(400, { error: { message: `(#${failCode}) Message failed to send`, code: failCode } });
      if (wa.mode === "fail-auth") return send(401, { error: { message: "Authentication Error", type: "OAuthException", code: 190 } });
      if (wa.mode === "fail-template" && body.type === "template") return send(404, { error: { message: "(#132001) Template name does not exist in the translation", code: 132001 } });
      if (wa.mode === "fail-window" && body.type === "text") {
        return send(400, { error: { message: "(#131047) Re-engagement message", code: 131047, error_data: { details: "More than 24 hours have passed since the customer last replied." } } });
      }
      send(200, { messaging_product: "whatsapp", contacts: [{ input: body.to, wa_id: body.to }], messages: [{ id: `wamid.E2E${wa.next++}` }] });
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

/** Signs a webhook body the way Meta does (X-Hub-Signature-256). */
function waSign(raw: string) {
  return "sha256=" + crypto.createHmac("sha256", WA_APP_SECRET).update(raw).digest("hex");
}

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 6000): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(150);
  }
  return null;
}

function section(t: string) {
  console.log(`\n▸ ${t}`);
}

// ---- cookie-aware client ----
let clients = 0;
class Client {
  cookie = "";
  /** Each test browser has its own address, as real visitors do, so limits per visitor don't add up across them. */
  private ip = ++clients;
  private sent = 0;
  protected from = () => `10.${Math.floor(this.sent++ / 200) % 250}.${this.ip >> 8}.${this.ip & 255}`;
  async fetch(pathname: string, opts: RequestInit = {}) {
    const headers = new Headers(opts.headers);
    headers.set("x-forwarded-for", this.from());
    if (this.cookie) headers.set("cookie", this.cookie);
    if (opts.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    const res = await fetch(BASE + pathname, { ...opts, headers, redirect: "manual" });
    const setCookies = res.headers.getSetCookie?.() ?? [];
    for (const sc of setCookies) {
      const [pair] = sc.split(";");
      const [name] = pair.split("=");
      if (name.trim() === "ela_session") this.cookie = pair.trim();
    }
    return res;
  }

  /** Same as fetch() but never forces a content-type — required for FormData uploads. */
  async fetchRaw(pathname: string, opts: RequestInit = {}) {
    const headers = new Headers(opts.headers);
    headers.set("x-forwarded-for", this.from());
    if (this.cookie) headers.set("cookie", this.cookie);
    return fetch(BASE + pathname, { ...opts, headers, redirect: "manual" });
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const OTP_FILE = process.env.OTP_LOG_FILE || path.join(process.cwd(), ".next", "otp-dev.log");

async function readOtp(phone: string): Promise<string | null> {
  for (let i = 0; i < 30; i++) {
    // Preferred: dedicated OTP file (reliable, flushed per write).
    try {
      const raw = fs.readFileSync(OTP_FILE, "utf8");
      const re = new RegExp(`^${phone}\\s+(\\d{6})$`, "gm");
      let last: string | null = null;
      let m: RegExpExecArray | null;
      while ((m = re.exec(raw))) last = m[1];
      if (last) return last;
    } catch {}
    // Fallback: parse the server stdout log.
    try {
      const raw = fs.readFileSync(LOG, "utf8");
      const re = new RegExp(`\\[Ela OTP\\]\\s+${phone}\\s+\\S+\\s+(\\d{6})`, "g");
      let last: string | null = null;
      let m: RegExpExecArray | null;
      while ((m = re.exec(raw))) last = m[1];
      if (last) return last;
    } catch {}
    await sleep(400);
  }
  return null;
}

function sign(orderId: string, paymentId: string) {
  return crypto.createHmac("sha256", KEY_SECRET).update(`${orderId}|${paymentId}`).digest("hex");
}

async function main() {
  console.log(`E2E against ${BASE}\n`);
  const waServer = await startFakeWhatsApp();
  // One test customer does a month's work in a minute. The limits themselves are tested in scripts/security.ts.
  const limits = new PrismaClient();
  const forget = setInterval(() => void limits.rateLimit.deleteMany({ where: { NOT: { key: { startsWith: "alert" } } } }).catch(() => {}), 1000);

  // ---------- Public menu ----------
  section("Public menu");
  const menuRes = await new Client().fetch("/api/menu");
  const menu = (await menuRes.json()).items as { id: string; name: string; price: number; discountPercent: number }[];
  ok(menuRes.status === 200, "GET /api/menu → 200");
  ok(menu.length >= 5, `menu has ${menu.length} items (>=5)`);
  const discounted = menu.find((m) => m.discountPercent > 0);
  ok(!!discounted, "at least one discounted item exists");

  // ---------- Branding ----------
  section("Branding (new logo)");
  const homeHtml = await (await new Client().fetch("/")).text();
  ok(homeHtml.includes("brand%2Fela-logo.png") || homeHtml.includes("/brand/ela-logo.png"), "site header uses the new logo");
  ok(!homeHtml.includes("ela-logo.jpeg"), "old logo is no longer referenced");
  const oldLogo = await new Client().fetch("/ela-logo.jpeg");
  ok(oldLogo.status === 404, "old logo file is retired");
  const favicon = await new Client().fetch("/icon.png");
  ok(favicon.status === 200 && (favicon.headers.get("content-type") || "").includes("image/png"), "favicon is the new emblem");
  const manifest = await (await new Client().fetch("/manifest.webmanifest")).json();
  ok(manifest.icons?.some((i: { src: string; purpose?: string }) => i.purpose === "maskable"), "install icon includes a maskable variant");
  const staffLoginHtml = await (await new Client().fetch("/staff/login")).text();
  ok(staffLoginHtml.includes("brand%2Fela-logo.png") || staffLoginHtml.includes("/brand/ela-logo.png"), "admin login shows the new logo");

  // ---------- Admin ----------
  section("Admin auth + guards");
  const admin = new Client();
  const alRes = await admin.fetch("/api/auth/staff/login", {
    method: "POST",
    body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
  });
  ok(alRes.status === 200, "admin login → 200");
  const me = await (await admin.fetch("/api/auth/me")).json();
  ok(me.user?.role === "admin", "session role = admin");
  const gwRzp = await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ paymentGateway: "RAZORPAY" }) });
  ok(gwRzp.status === 200 && (await gwRzp.json()).payments?.active === "razorpay", "admin picks the online payment gateway (Razorpay for the first checks)");

  const anonMenu = await new Client().fetch("/api/menu", { method: "POST", body: JSON.stringify({ name: "x", price: 100 }) });
  ok(anonMenu.status === 403, "anonymous POST /api/menu → 403");

  section("Admin menu CRUD + discount");
  const createRes = await admin.fetch("/api/menu", {
    method: "POST",
    body: JSON.stringify({ name: "E2E Test Dish", price: 200, discountPercent: 25, stock: 10, category: "Test" }),
  });
  ok(createRes.status === 201, "create item → 201");
  const testItem = (await createRes.json()).item as { id: string };
  const patchRes = await admin.fetch(`/api/menu/${testItem.id}`, { method: "PATCH", body: JSON.stringify({ price: 240 }) });
  ok(patchRes.status === 200, "update item → 200");

  section("Admin creates kitchen staff");
  const kitchenUser = `kitchen_e2e_${Date.now().toString().slice(-6)}`;
  const kitchenPass = "Copper-Pan-4821";
  const staffRes = await admin.fetch("/api/staff", {
    method: "POST",
    body: JSON.stringify({ username: kitchenUser, password: kitchenPass, name: "E2E Cook" }),
  });
  ok(staffRes.status === 201, "create kitchen staff → 201");
  const shortPw = await admin.fetch("/api/staff", { method: "POST", body: JSON.stringify({ username: "x_e2e", password: "12" }) });
  ok(shortPw.status === 400, "reject short password → 400");

  // ---------- Kitchen ----------
  section("Kitchen auth");
  const kitchen = new Client();
  const klRes = await kitchen.fetch("/api/auth/staff/login", { method: "POST", body: JSON.stringify({ username: kitchenUser, password: kitchenPass }) });
  ok(klRes.status === 200, "kitchen login → 200");
  const kme = await (await kitchen.fetch("/api/auth/me")).json();
  ok(kme.user?.role === "kitchen", "session role = kitchen");

  // ---------- Customer OTP: sign up vs login ----------
  section("Customer WhatsApp OTP sign-up & login");
  const phone = "9" + String(Date.now()).slice(-9); // unique 10-digit

  // Unregistered number cannot "log in" — it is guided to sign up (spec #2).
  const loginUnknown = await new Client().fetch("/api/auth/otp/request", { method: "POST", body: JSON.stringify({ phone, mode: "login" }) });
  const luJson = await loginUnknown.json();
  ok(loginUnknown.status === 404 && luJson.notRegistered === true, "login with unregistered number → 404 + notRegistered");

  const reqOtp = await new Client().fetch("/api/auth/otp/request", { method: "POST", body: JSON.stringify({ phone, mode: "signup" }) });
  ok(reqOtp.status === 200, "sign-up OTP → 200");
  const code = await readOtp("91" + phone);
  ok(!!code, `OTP captured from server log (${code})`);

  const customer = new Client();
  const badVerify = await customer.fetch("/api/auth/otp/verify", { method: "POST", body: JSON.stringify({ phone, code: "000000" }) });
  ok(badVerify.status === 400, "wrong OTP → 400");
  const verify = await customer.fetch("/api/auth/otp/verify", { method: "POST", body: JSON.stringify({ phone, code, name: "E2E Customer" }) });
  ok(verify.status === 200, "correct OTP → 200 (account created + logged in)");
  const meCust = await (await customer.fetch("/api/auth/me")).json();
  ok(meCust.user?.name === "E2E Customer", "profile name saved at sign-up (not asked again)");

  // Now registered: login mode is accepted (throttle makes an immediate resend 429).
  const loginKnown = await new Client().fetch("/api/auth/otp/request", { method: "POST", body: JSON.stringify({ phone, mode: "login" }) });
  ok(loginKnown.status === 200 || loginKnown.status === 429, "login with registered number accepted (no 404)");

  // ---------- Website content (#6/#7) ----------
  section("Website content: homepage dish, offer banner, contact");
  const homeNow = async () => (await new Client().fetch("/")).text();
  const featuredOf = (html: string) => html.match(/data-featured-id="([^"]+)"/)?.[1] ?? null;
  const featuredPrice = (html: string) => Number(html.match(/data-featured-price="(\d+)"/)?.[1] ?? NaN);
  const eff = (m: { price: number; discountPercent: number }) => Math.round((m.price * (100 - m.discountPercent)) / 100);
  ok((await new Client().fetch("/api/admin/site")).status === 401, "website settings need a login → 401");
  ok((await customer.fetch("/api/admin/site")).status === 403, "customers can't open website settings → 403");
  ok((await kitchen.fetch("/api/admin/site", { method: "PATCH", body: JSON.stringify({ promoActive: false }) })).status === 403, "kitchen staff can't change the website → 403");
  const siteRes = await admin.fetch("/api/admin/site");
  const site0 = await siteRes.json();
  ok(siteRes.status === 200 && site0.content === null && !!site0.preview?.featured?.id, "admin opens Website (nothing chosen yet → automatic dish)");
  const home0 = await homeNow();
  ok(!home0.includes("Onam Sadya Feast") && !home0.includes("₹349"), "the old hard-coded dish and price are gone from the homepage");
  ok(featuredOf(home0) === site0.preview.featured.id, "until a dish is chosen, the homepage shows the first dish in stock");
  ok(!home0.includes('href="#"'), "no dead social-media links");

  const fish = menu.find((m) => /fish/i.test(m.name)) ?? menu[2];
  await admin.fetch(`/api/menu/${fish.id}`, { method: "PATCH", body: JSON.stringify({ servingInfo: "Serves 1" }) });
  const setFeat = await admin.fetch("/api/admin/site", {
    method: "PATCH",
    body: JSON.stringify({ featuredItemId: fish.id, featuredLabel: "Most Popular", featuredNote: "Kudam puli fish curry, kappa and rice" }),
  });
  ok(setFeat.status === 200 && (await setFeat.json()).preview.featured.id === fish.id, "admin chooses the homepage dish and its badge");
  const home1 = await waitFor(async () => {
    const h = await homeNow();
    return featuredOf(h) === fish.id ? h : null;
  });
  ok(!!home1, "the homepage shows the chosen dish straight away");
  ok(
    !!home1 && home1.includes("Most Popular") && home1.includes("Kudam puli fish curry, kappa and rice") && home1.includes("Serves 1") && featuredPrice(home1) === eff(fish),
    "…with its badge, description, serving and the menu's real price",
  );
  await admin.fetch(`/api/menu/${fish.id}`, { method: "PATCH", body: JSON.stringify({ price: fish.price + 20 }) });
  const home2 = await waitFor(async () => {
    const h = await homeNow();
    return featuredPrice(h) === eff({ ...fish, price: fish.price + 20 }) ? h : null;
  });
  ok(!!home2, "a price change in Menu updates the homepage dish — no code change");
  await admin.fetch(`/api/menu/${fish.id}`, { method: "PATCH", body: JSON.stringify({ available: false }) });
  const home3 = await waitFor(async () => {
    const h = await homeNow();
    const f = featuredOf(h);
    return f && f !== fish.id ? h : null;
  });
  ok(!!home3, "a hidden dish is never advertised — the card falls back to a dish in stock");
  ok((await (await admin.fetch("/api/admin/site")).json()).preview.featuredHidden === true, "…and the admin is told why");
  await admin.fetch(`/api/menu/${fish.id}`, { method: "PATCH", body: JSON.stringify({ available: true, price: fish.price }) });

  ok((await admin.fetch("/api/admin/site", { method: "PATCH", body: JSON.stringify({ promoActive: true, promoText: "" }) })).status === 400, "the offer banner can't go on without text");
  await admin.fetch("/api/admin/site", { method: "PATCH", body: JSON.stringify({ promoActive: true, promoText: "Free delivery this weekend", promoCode: "weekend" }) });
  const home4 = await waitFor(async () => {
    const h = await homeNow();
    return h.includes("Free delivery this weekend") ? h : null;
  });
  ok(!!home4 && home4.includes("WEEKEND"), "the offer banner shows on the homepage with its code");
  await admin.fetch("/api/admin/site", { method: "PATCH", body: JSON.stringify({ promoActive: false }) });
  ok(!!(await waitFor(async () => !(await homeNow()).includes("Free delivery this weekend"))), "switching the offer off removes it");

  const contactRes = await admin.fetch("/api/admin/site", {
    method: "PATCH",
    body: JSON.stringify({
      phone: "+91 90000 11111",
      instagramUrl: "https://instagram.com/elaandco",
      deliveryTime: "40 min",
      openingHours: "Mon–Sat, 11 AM – 9 PM",
      heroStats: [{ value: "", label: "" }, { value: "100%", label: "Homemade" }, { value: "", label: "Avg delivery" }],
    }),
  });
  ok(contactRes.status === 200, "admin saves contact details, delivery time and highlights");
  const pubSite = await (await new Client().fetch("/api/site")).json();
  ok(
    pubSite.info?.phone === "+91 90000 11111" && pubSite.info.socials.instagram === "https://instagram.com/elaandco" && pubSite.info.deliveryTime === "40 min",
    "the public details (footer on every page) reflect the change",
  );
  const home5 = await waitFor(async () => {
    const h = await homeNow();
    return h.includes("+91 90000 11111") ? h : null;
  });
  ok(!!home5 && home5.includes("https://instagram.com/elaandco") && home5.includes("40 min") && home5.includes("Mon–Sat, 11 AM – 9 PM"), "homepage footer, delivery time and hours use the new details");
  ok((await admin.fetch("/api/admin/site", { method: "PATCH", body: JSON.stringify({ featuredItemId: "nope" }) })).status === 400, "only a real menu dish can be featured");
  ok((await admin.fetch("/api/admin/site", { method: "PATCH", body: JSON.stringify({ instagramUrl: "javascript:alert(1)" }) })).status === 400, "unsafe links are rejected");
  ok((await admin.fetch("/api/admin/site", { method: "PATCH", body: JSON.stringify({ email: "not-an-email" }) })).status === 400, "an invalid email is rejected");
  const siteAudit = await (await admin.fetch("/api/admin/audit?action=site.updated&limit=5")).json();
  ok(siteAudit.total > 0, "website changes are audited");

  // ---------- Delivery locations ----------
  section("Delivery locations");
  const locRes = await admin.fetch("/api/locations", {
    method: "POST",
    body: JSON.stringify({ name: "E2E Area " + Date.now().toString().slice(-5), area: "Test zone", deliveryFee: 45, active: true }),
  });
  const locJson = await locRes.json();
  ok(locRes.status === 201, `admin creates delivery location → 201 ${locRes.status !== 201 ? JSON.stringify(locJson) : ""}`);
  const locationId: string = locJson.location.id;
  const pubLocs = await (await new Client().fetch("/api/locations")).json();
  ok(pubLocs.locations.some((l: { id: string }) => l.id === locationId), "location visible publicly");
  const custLoc = await customer.fetch("/api/locations", { method: "POST", body: JSON.stringify({ name: "Nope" }) });
  ok(custLoc.status === 403, "customer cannot create locations → 403");

  // ---------- Policy pages ----------
  section("Policy pages: terms, privacy, refund, delivery, contact, about");
  const plain = (html: string) =>
    html
      .replace(/<[^>]*>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, " ");
  const policyPage = async (p: string) => {
    const r = await new Client().fetch(p);
    const html = await r.text();
    return { status: r.status, html, text: plain(html) };
  };
  const POLICY_PAGES: [string, string][] = [
    ["/terms", "Terms & Conditions"],
    ["/privacy", "Privacy Policy"],
    ["/refund", "Refund & Cancellation Policy"],
    ["/delivery", "How we get it to you."],
    ["/contact", "We'd love to hear from you."],
    ["/about", "Flavours wrapped in tradition."],
  ];
  const policyHtml: Record<string, { status: number; html: string; text: string }> = {};
  for (const [p] of POLICY_PAGES) policyHtml[p] = await policyPage(p);
  ok(POLICY_PAGES.every(([p, h]) => policyHtml[p].status === 200 && policyHtml[p].text.includes(h)), "all six policy pages open without logging in");
  const linksAll = (html: string) => POLICY_PAGES.every(([p]) => html.includes(`href="${p}"`));
  ok(linksAll(await (await new Client().fetch("/")).text()) && POLICY_PAGES.every(([p]) => linksAll(policyHtml[p].html)), "every page's footer links to all six");
  const terms = policyHtml["/terms"].text;
  ok(/pay online/.test(terms) && !terms.includes("Cash on Delivery basis") && !terms.includes("elaandco.in"), "terms describe online payment (not 'cash on delivery only') and name the real site");
  const privacy = policyHtml["/privacy"].text;
  ok(privacy.includes("Reply STOP") && privacy.includes("never see or store your card or UPI details"), "privacy policy covers WhatsApp offers (STOP) and card data");
  // Contact details come from Admin → Website (changed in the website section above).
  const contactNow = await waitFor(async () => {
    const c = await policyPage("/contact");
    return c.text.includes("+91 90000 11111") ? c.text : null;
  });
  ok(
    !!contactNow && contactNow.includes("Mon–Sat, 11 AM – 9 PM") && contactNow.includes("Nithya Sahayamatha Bhavan") && contactNow.includes("Grievance"),
    "contact page shows the phone and hours from Admin → Website, the registered address and the grievance officer",
  );
  // The delivery policy states the live areas, fees, slots and rules — not the old hard-coded text.
  const storeRules = await (await new Client().fetch("/api/settings")).json();
  const pubSlots = ((await (await new Client().fetch("/api/slots")).json()).slots ?? []) as { label: string }[];
  const deliveryNow = await waitFor(async () => {
    const d = await policyPage("/delivery");
    return d.text.includes(locJson.location.name) ? d.text : null;
  });
  ok(!!deliveryNow && deliveryNow.includes(`${locJson.location.name} (Test zone) — ₹45 delivery`), "a newly added delivery area appears on the delivery policy with its fee");
  ok(
    !!deliveryNow && (pubLocs.locations as { name: string }[]).every((l) => deliveryNow.includes(l.name)) && pubSlots.every((s) => deliveryNow.includes(s.label)),
    "the delivery policy lists every active area and time slot",
  );
  const sameDayOk = storeRules.orderCutoffMinutes > 0 ? deliveryNow?.includes("Order before") : deliveryNow?.includes("we don't offer same-day delivery");
  const daysOk = JSON.stringify(storeRules.deliveryDays) === "[1,2,3,4,5,6]" ? deliveryNow?.includes("We deliver Monday to Saturday") : deliveryNow?.includes("We deliver");
  ok(
    !!sameDayOk && !!daysOk && !!deliveryNow?.includes(`up to ${storeRules.maxPreorderDays} days ahead`) && !deliveryNow.includes("₹799"),
    "delivery days, same-day rule and pre-order window match the store settings",
  );
  const sitemap = await (await new Client().fetch("/sitemap.xml")).text();
  ok(POLICY_PAGES.every(([p]) => sitemap.includes(`${p}</loc>`)), "the sitemap lists the policy pages");

  // ---------- Coupons ----------
  section("Coupons");
  const couponCode = "E2E" + Date.now().toString().slice(-6);
  const cRes = await admin.fetch("/api/coupons", {
    method: "POST",
    body: JSON.stringify({ code: couponCode, discountType: "PERCENT", value: 10, minOrder: 100, active: true }),
  });
  ok(cRes.status === 201, `admin creates coupon → 201 ${cRes.status !== 201 ? JSON.stringify(await cRes.json()) : ""}`);
  const dupe = await admin.fetch("/api/coupons", { method: "POST", body: JSON.stringify({ code: couponCode, discountType: "PERCENT", value: 5 }) });
  ok(dupe.status === 409, "duplicate coupon code → 409");
  const badCoupon = await customer.fetch("/api/coupons/validate", { method: "POST", body: JSON.stringify({ code: "NOPE" + Date.now(), subtotal: 500 }) });
  ok((await badCoupon.json()).ok === false, "invalid coupon rejected");
  const lowCart = await customer.fetch("/api/coupons/validate", { method: "POST", body: JSON.stringify({ code: couponCode, subtotal: 50 }) });
  ok((await lowCart.json()).ok === false, "coupon below min order rejected");
  const goodCoupon = await customer.fetch("/api/coupons/validate", { method: "POST", body: JSON.stringify({ code: couponCode, subtotal: 500 }) });
  const gc = await goodCoupon.json();
  ok(gc.ok === true && gc.discount === 50, `valid coupon → ₹${gc.discount} off 500`);

  // Slots are seeded, so every order below must carry a delivery date + slot.
  const availEarly = await (await new Client().fetch(`/api/delivery/availability?locationId=${locationId}`)).json();
  const sched: { deliveryDate?: string; deliverySlotId?: string } =
    availEarly.days?.[0]?.slots?.[0]
      ? { deliveryDate: availEarly.days[0].date, deliverySlotId: availEarly.days[0].slots[0].id }
      : {};

  // ---------- Razorpay order + verify ----------
  section("Order + Razorpay create + signature verify");
  const orderItems = [
    { id: discounted!.id, qty: 2 },
    { id: menu.find((m) => m.id !== discounted!.id)!.id, qty: 1 },
  ];
  const orderRes = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: orderItems, name: "E2E Customer", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, couponCode, paymentMethod: "razorpay" }),
  });
  const orderData = await orderRes.json();
  ok(orderRes.status === 200, `create razorpay order → 200 ${orderRes.status !== 200 ? JSON.stringify(orderData) : ""}`);
  ok(!!orderData.razorpay?.orderId?.startsWith("order_"), "Razorpay order_id returned");
  ok(orderData.order.discountTotal > 0, `discount applied (saved ₹${orderData.order?.discountTotal})`);
  ok(orderData.order.couponDiscount > 0 && orderData.order.couponCode === couponCode, `coupon applied server-side (−₹${orderData.order?.couponDiscount})`);
  ok(orderData.order.deliveryFee === 45, `delivery fee from location (₹${orderData.order?.deliveryFee})`);
  ok(
    orderData.order.total === orderData.order.subtotal - orderData.order.couponDiscount + orderData.order.deliveryFee,
    "total = subtotal − coupon + delivery",
  );

  const rzpOrderId = orderData.razorpay.orderId;
  const dbOrderId = orderData.order.id;
  const fakePayment = "pay_e2e_" + crypto.randomBytes(6).toString("hex");

  const badSig = await customer.fetch("/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: rzpOrderId, razorpay_payment_id: fakePayment, razorpay_signature: "deadbeef" }),
  });
  ok(badSig.status === 400, "bad signature → 400 (not marked paid)");

  const goodSig = sign(rzpOrderId, fakePayment);
  const verifyPay = await customer.fetch("/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: rzpOrderId, razorpay_payment_id: fakePayment, razorpay_signature: goodSig }),
  });
  const paid = await verifyPay.json();
  ok(verifyPay.status === 200, "valid signature → 200");
  ok(paid.order?.paymentStatus === "PAID", "order marked PAID");
  ok(!!paid.order?.invoiceNo?.startsWith("ELA-"), `invoice generated (${paid.order?.invoiceNo})`);

  section("Customer order history + single order");
  const myOrders = await (await customer.fetch("/api/orders")).json();
  ok(Array.isArray(myOrders.orders) && myOrders.orders.some((o: { id: string }) => o.id === dbOrderId), "order appears in history");
  const single = await customer.fetch(`/api/orders/${dbOrderId}`);
  ok(single.status === 200, "GET /api/orders/[id] → 200");

  // ---------- COD + stock decrement ----------
  section("Cash on Delivery + stock decrement");
  const before = ((await (await admin.fetch("/api/menu?all=1")).json()).items as { id: string; stock: number | null }[]).find((m) => m.id === testItem.id);
  // add testItem to menu availability check: order the test dish (stock 10) via COD
  const codRes = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: testItem.id, qty: 3 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "cod" }),
  });
  const cod = await codRes.json();
  ok(codRes.status === 200 && cod.paymentMethod === "cod", "COD order placed → 200");
  ok(!!cod.order?.invoiceNo, "COD order has invoice immediately");
  const after = ((await (await admin.fetch("/api/menu?all=1")).json()).items as { id: string; stock: number | null }[]).find((m) => m.id === testItem.id);
  ok((before?.stock ?? 0) - (after?.stock ?? 0) === 3, `stock decremented 3 (${before?.stock} → ${after?.stock})`);

  // ---------- Kitchen status flow ----------
  section("Kitchen updates status");
  const st1 = await kitchen.fetch(`/api/orders/${dbOrderId}/status`, { method: "PATCH", body: JSON.stringify({ status: "OUT_FOR_DELIVERY" }) });
  ok(st1.status === 200, "kitchen → Out for delivery (200)");
  const st2 = await kitchen.fetch(`/api/orders/${dbOrderId}/status`, { method: "PATCH", body: JSON.stringify({ status: "DELIVERED" }) });
  ok((await st2.json()).order?.status === "DELIVERED", "kitchen → Delivered");
  const custStatus = await customer.fetch(`/api/orders/${dbOrderId}/status`, { method: "PATCH", body: JSON.stringify({ status: "PLACED" }) });
  ok(custStatus.status === 403, "customer cannot change status → 403");

  // ---------- Store open/close ----------
  section("Store open/close");
  await admin.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ acceptingOrders: false }) });
  const closedOrder = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "cod" }),
  });
  ok(closedOrder.status === 403, "orders blocked when store closed → 403");
  await admin.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ acceptingOrders: true }) });
  const reopened = await (await new Client().fetch("/api/settings")).json();
  ok(reopened.acceptingOrders === true, "store reopened");

  // ---------- Analytics ----------
  section("Analytics");
  for (const range of ["daily", "weekly", "monthly"]) {
    const a = await (await admin.fetch(`/api/admin/analytics?range=${range}`)).json();
    ok(Array.isArray(a.series) && a.series.length > 0, `${range}: series present (${a.series?.length} buckets)`);
  }
  const daily = await (await admin.fetch("/api/admin/analytics?range=daily")).json();
  ok(daily.summary.totalOrders >= 2, `analytics counts orders (${daily.summary.totalOrders})`);
  ok(daily.topItems.length > 0, "top sellers computed");
  ok(daily.summary.totalRevenue > 0, `revenue tracked (₹${daily.summary.totalRevenue})`);

  // ---------- Accounts (invoices) ----------
  section("Accounts module");
  const acc = await (await admin.fetch("/api/admin/accounts")).json();
  ok(Array.isArray(acc.invoices) && acc.invoices.length > 0, `invoices listed (${acc.invoices?.length})`);
  ok(acc.invoices.some((i: { id: string }) => i.id === dbOrderId), "paid order appears in accounts");
  ok(acc.summary.total > 0, `accounts summary totals (₹${acc.summary?.total})`);
  const paidOnly = await (await admin.fetch("/api/admin/accounts?status=PAID")).json();
  ok(paidOnly.invoices.every((i: { paymentStatus: string }) => i.paymentStatus === "PAID"), "status filter works");
  const manual = await admin.fetch("/api/admin/accounts", {
    method: "POST",
    body: JSON.stringify({ customerName: "Walk-in E2E", customerPhone: "+919000000000", items: [{ name: "Sadya", price: 300, qty: 2 }], paid: true }),
  });
  const manualJson = await manual.json();
  ok(manual.status === 201 && manualJson.order?.invoiceNo, `manual invoice created (${manualJson.order?.invoiceNo})`);
  ok(manualJson.order?.total === 600, "manual invoice total computed");
  const custAcc = await customer.fetch("/api/admin/accounts");
  ok(custAcc.status === 403, "accounts are admin-only → 403");

  // ---------- CRM ----------
  section("CRM module");
  const crm = await (await admin.fetch("/api/admin/crm")).json();
  ok(Array.isArray(crm.customers) && crm.customers.length > 0, `CRM lists customers (${crm.customers?.length})`);
  const crmMe = crm.customers.find((c: { phone: string }) => c.phone.endsWith(phone.slice(-10)));
  ok(!!crmMe, "E2E customer present in CRM");
  ok(crmMe.totalOrders >= 2 && crmMe.totalSpent > 0, `aggregates computed (${crmMe?.totalOrders} orders, ₹${crmMe?.totalSpent})`);
  const crmPatch = await admin.fetch(`/api/admin/crm/${crmMe.id}`, { method: "PATCH", body: JSON.stringify({ notes: "VIP e2e" }) });
  ok(crmPatch.status === 200, "admin can save CRM notes");

  // ---------- Reviews ----------
  section("Reviews management");
  const revCreate = await admin.fetch("/api/reviews", {
    method: "POST",
    body: JSON.stringify({ authorName: "E2E Reviewer", location: "Trivandrum", rating: 5, body: "Excellent sadya, e2e verified.", published: true }),
  });
  const revJson = await revCreate.json();
  ok(revCreate.status === 201, "admin creates review → 201");
  const reviewId: string = revJson.review.id;
  const pubRevs = await (await new Client().fetch("/api/reviews")).json();
  ok(pubRevs.reviews.some((r: { id: string }) => r.id === reviewId), "published review is public");
  const submitted = await new Client().fetch("/api/reviews/submit", {
    method: "POST",
    body: JSON.stringify({ authorName: "Walk-in", location: "Pattom", rating: 4, body: "Submitted via collection link." }),
  });
  ok(submitted.status === 200, "public review submission → 200");
  const allRevs = await (await admin.fetch("/api/reviews?all=1")).json();
  ok(allRevs.reviews.some((r: { source: string; published: boolean }) => r.source === "collected" && !r.published), "submitted review is unpublished (moderation)");
  const pubRevs2 = await (await new Client().fetch("/api/reviews")).json();
  ok(!pubRevs2.reviews.some((r: { source: string }) => r.source === "collected"), "unmoderated review not shown publicly");
  await admin.fetch(`/api/reviews/${reviewId}`, { method: "DELETE" });

  // ---------- Support tickets ----------
  section("Support tickets");
  const tRes = await customer.fetch("/api/tickets", {
    method: "POST",
    body: JSON.stringify({ category: "Delivery Issue", subject: "E2E test complaint", body: "The order arrived late.", orderId: dbOrderId }),
  });
  const tJson = await tRes.json();
  ok(tRes.status === 201 && tJson.ticket?.ticketNo?.startsWith("TKT-"), `ticket created (${tJson.ticket?.ticketNo})`);
  const ticketId: string = tJson.ticket.id;
  const staffReply = await admin.fetch(`/api/tickets/${ticketId}`, { method: "PATCH", body: JSON.stringify({ message: "Sorry! Looking into it.", internal: false }) });
  ok(staffReply.status === 200, "admin replies to ticket");
  await admin.fetch(`/api/tickets/${ticketId}`, { method: "PATCH", body: JSON.stringify({ message: "Internal: refund approved", internal: true }) });
  const custView = await (await customer.fetch("/api/tickets")).json();
  const myTicket = custView.tickets.find((t: { id: string }) => t.id === ticketId);
  ok(!!myTicket, "customer sees own ticket");
  ok(!myTicket.messages.some((m: { body: string }) => m.body.includes("Internal:")), "internal note hidden from customer");
  const staffView = await (await admin.fetch("/api/tickets")).json();
  const adminTicket = staffView.tickets.find((t: { id: string }) => t.id === ticketId);
  ok(adminTicket.messages.some((m: { internal: boolean }) => m.internal), "admin sees internal note");
  const custEscalate = await customer.fetch(`/api/tickets/${ticketId}`, { method: "PATCH", body: JSON.stringify({ status: "RESOLVED" }) });
  ok(custEscalate.status === 403, "customer cannot set ticket status → 403");
  const resolved = await admin.fetch(`/api/tickets/${ticketId}`, { method: "PATCH", body: JSON.stringify({ status: "RESOLVED" }) });
  ok((await resolved.json()).ticket?.status === "RESOLVED", "admin resolves ticket");

  // ---------- Label QR scan lookup ----------
  section("Delivery label scan");
  const scanFull = await kitchen.fetch("/api/orders/scan", { method: "POST", body: JSON.stringify({ code: dbOrderId }) });
  ok((await scanFull.json()).order?.id === dbOrderId, "scan by full order id finds order");
  const scanShort = await kitchen.fetch("/api/orders/scan", { method: "POST", body: JSON.stringify({ code: dbOrderId.slice(-6) }) });
  ok(scanShort.status === 200, "scan by short code finds order");
  const scanBad = await kitchen.fetch("/api/orders/scan", { method: "POST", body: JSON.stringify({ code: "zzzznotanorder" }) });
  ok(scanBad.status === 404, "unknown scan code → 404");
  const scanCust = await customer.fetch("/api/orders/scan", { method: "POST", body: JSON.stringify({ code: dbOrderId }) });
  ok(scanCust.status === 403, "customers cannot scan → 403");

  // Printed label: QR + order id + delivery essentials, but never a (soon stale) status.
  const labelRes = await kitchen.fetch(`/orders/${dbOrderId}/label`);
  const labelHtml = await labelRes.text();
  ok(labelRes.status === 200 && labelHtml.includes("<svg"), "delivery label renders with its QR code");
  ok(labelHtml.includes(dbOrderId.slice(-6).toUpperCase()), "label shows the order id");
  ok(labelHtml.includes("/brand/ela-logo.png"), "label carries the new logo");
  ok(
    !/Order confirmed|Preparing|On the way|Out for delivery|Delivered|Cancelled|Awaiting payment|Status/.test(labelHtml),
    "label shows no order status",
  );

  // Share: a secret link opens the label or invoice without logging in — only that order's.
  const shareOf = (html: string) => new URL((html.match(/data-share-url="([^"]+)"/)?.[1] ?? "http://x/").replace(/&amp;/g, "&"));
  const pathOf = (u: URL) => u.pathname + u.search;
  // Refused links show the not-found page (status 200 once the loading screen has streamed) and none of the document.
  const refused = async (p: string) => {
    const r = await new Client().fetch(p);
    const h = await r.text();
    return (r.status === 404 || h.includes("This page has wandered off")) && !/Billed To|label-order-id|confidential/.test(h);
  };
  const labelShare = shareOf(labelHtml);
  ok(labelShare.pathname === `/s/label/${dbOrderId}` && labelShare.searchParams.get("k")?.length === 32, "the label has a Share button with a secret link");
  const sharedLabel = await new Client().fetch(pathOf(labelShare));
  ok(sharedLabel.status === 200 && (await sharedLabel.text()).includes(dbOrderId.slice(-6).toUpperCase()), "anyone with the label link opens it without logging in");
  const wrongKey = new URL(labelShare);
  wrongKey.searchParams.set("k", "x".repeat(32));
  ok(await refused(pathOf(wrongKey)), "a wrong key shows nothing");
  ok(await refused(`/s/invoice/${dbOrderId}${labelShare.search}`), "a label link can't be turned into an invoice link");
  const invShare = shareOf(await (await customer.fetch(`/orders/${dbOrderId}/invoice`)).text());
  ok(invShare.pathname === `/s/invoice/${dbOrderId}`, "the invoice has a Share button too");
  const sharedInv = await new Client().fetch(pathOf(invShare));
  const sharedInvHtml = await sharedInv.text();
  ok(sharedInv.status === 200 && sharedInvHtml.includes("Billed To") && !sharedInvHtml.includes("Back To Orders"), "the shared invoice opens without logging in (no app links)");
  ok(await refused(`/s/invoice/${cod.order.id}${invShare.search}`), "…and can't be edited to open another order");

  // ---------- QR scan moves the order to its next step (#38) ----------
  section("QR scan advances the order");
  const scanAdv = (code: string, c: Client = kitchen) =>
    c.fetch("/api/orders/scan", { method: "POST", body: JSON.stringify({ code, advance: true }) });
  const scanOrderId: string = cod.order.id;

  const adv1 = await scanAdv(scanOrderId);
  const a1 = await adv1.json();
  ok(adv1.status === 200 && a1.from === "PLACED" && a1.to === "PREPARING", "scan moves Confirmed → Preparing");
  ok(typeof a1.message === "string" && a1.message.includes("Preparing"), `scan returns a confirmation ("${a1.message}")`);

  const dup = await scanAdv(scanOrderId);
  const dupJ = await dup.json();
  ok(dup.status === 409 && dupJ.duplicate === true, "immediate re-read of the same label is ignored");
  const afterDup = await (await admin.fetch(`/api/orders/${scanOrderId}`)).json();
  ok(afterDup.order?.status === "PREPARING", "the double read did not skip a step");

  await ageStatusChange(scanOrderId);
  const adv2 = await (await scanAdv(scanOrderId.slice(-6))).json();
  ok(adv2.to === "OUT_FOR_DELIVERY", "next scan (short code) → Out for delivery");
  await ageStatusChange(scanOrderId);
  const adv3 = await (await scanAdv(cod.order.invoiceNo)).json();
  ok(adv3.to === "DELIVERED", "next scan (invoice number) → Delivered");
  await ageStatusChange(scanOrderId);
  const adv4 = await scanAdv(scanOrderId);
  const a4 = await adv4.json();
  ok(adv4.status === 409 && a4.final === true && /final/i.test(a4.error), "Delivered is final — further scans are refused");

  const unknownScan = await scanAdv("zzzznotanorder");
  ok(unknownScan.status === 404 && /No order/.test((await unknownScan.json()).error), "unknown QR → 404 with a clear message");
  const custAdv = await scanAdv(scanOrderId, customer);
  ok(custAdv.status === 403, "customers cannot advance orders → 403");

  const scanAudit = await (await admin.fetch(`/api/admin/audit?action=order.status_changed&q=${scanOrderId}`)).json();
  ok(scanAudit.logs.filter((l: { summary: string }) => /QR scan/.test(l.summary)).length === 3, "each scan step is in the audit trail");

  // Workflow is configurable by the admin.
  const kGet = await kitchen.fetch("/api/admin/settings");
  ok(kGet.status === 200 && (await kGet.json()).scanSteps?.length === 4, "kitchen can read the scan workflow");
  const kPatch = await kitchen.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ scanSteps: ["PLACED", "DELIVERED"] }) });
  ok(kPatch.status === 403, "only admins can change the scan workflow → 403");
  const custGet = await customer.fetch("/api/admin/settings");
  ok(custGet.status === 403, "customers cannot read staff settings → 403");
  const wf = await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ scanSteps: ["OUT_FOR_DELIVERY"] }) });
  const wfJ = await wf.json();
  ok(
    wf.status === 200 && JSON.stringify(wfJ.scanSteps) === JSON.stringify(["PLACED", "OUT_FOR_DELIVERY", "DELIVERED"]),
    "admin skips Preparing (Confirmed and Delivered are always kept)",
  );

  const cod2 = await (
    await customer.fetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "cod" }),
    })
  ).json();
  const skip = await (await scanAdv(cod2.order.id)).json();
  ok(skip.from === "PLACED" && skip.to === "OUT_FOR_DELIVERY", "configured workflow goes Confirmed → Out for delivery");
  await admin.fetch("/api/admin/settings", {
    method: "PATCH",
    body: JSON.stringify({ scanSteps: ["PLACED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] }),
  });

  // Orders outside the fulfilment path can't be moved by a scan.
  const cancelIt = await kitchen.fetch(`/api/orders/${cod2.order.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "CANCELLED" }) });
  ok(cancelIt.status === 200, "order cancelled from the board");
  await ageStatusChange(cod2.order.id);
  const scanCancelled = await scanAdv(cod2.order.id);
  ok(scanCancelled.status === 409 && /cancelled/.test((await scanCancelled.json()).error), "cancelled order is not advanced");
  const sameAgain = await (await kitchen.fetch(`/api/orders/${cod2.order.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "CANCELLED" }) })).json();
  ok(sameAgain.changed === false, "re-selecting the same status is a no-op (no duplicate customer message)");

  const pend = await (
    await customer.fetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "razorpay" }),
    })
  ).json();
  const scanPending = await scanAdv(pend.order.id);
  ok(scanPending.status === 409 && /payment/.test((await scanPending.json()).error), "unpaid order is not advanced");

  // ---------- Memberships / subscriptions ----------
  section("Memberships (plans + benefits)");
  const planRes = await admin.fetch("/api/plans", {
    method: "POST",
    body: JSON.stringify({
      name: "E2E Gold",
      description: "Test plan",
      price: 499,
      interval: "MONTHLY",
      discountPercent: 10,
      freeDelivery: true,
      benefits: ["Free delivery", "Priority kitchen"],
      active: true,
    }),
  });
  const planJson = await planRes.json();
  ok(planRes.status === 201, `admin creates plan → 201 ${planRes.status !== 201 ? JSON.stringify(planJson) : ""}`);
  const planId: string = planJson.plan.id;
  const rzpLinked = Boolean(planJson.plan.razorpayPlanId);
  console.log(`    ${rzpLinked ? "·" : "!"} Razorpay plan link: ${rzpLinked ? planJson.plan.razorpayPlanId : "NOT linked (Subscriptions likely disabled on the account)"}`);

  const pubPlans = await (await new Client().fetch("/api/plans")).json();
  ok(pubPlans.plans.some((p: { id: string }) => p.id === planId), "active plan is public");
  const custPlan = await customer.fetch("/api/plans", { method: "POST", body: JSON.stringify({ name: "Nope", price: 1 }) });
  ok(custPlan.status === 403, "customer cannot create plans → 403");

  // No membership yet → member pricing must NOT apply.
  const preMe = await (await customer.fetch("/api/auth/me")).json();
  ok(preMe.membership?.active === false, "customer has no active membership yet");

  // Simulate an activated membership directly in the DB (Razorpay's hosted mandate
  // screen can't be automated), then re-check that benefits apply server-side.
  const activated = await activateMembershipForTest(crmMe.id, planId);
  ok(activated, "test membership activated in DB");

  const memberMe = await (await customer.fetch("/api/auth/me")).json();
  ok(memberMe.membership?.active === true && memberMe.membership?.discountPercent === 10, "session reports active membership + benefits");

  const memberOrder = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E Member", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "cod" }),
  });
  const mo = await memberOrder.json();
  ok(memberOrder.status === 200, "member places order → 200");
  ok(mo.order?.membershipDiscount > 0, `member discount applied (−₹${mo.order?.membershipDiscount})`);
  ok(mo.order?.deliveryFee === 0, "member gets free delivery");
  ok(
    mo.order?.total === mo.order?.subtotal - mo.order?.membershipDiscount - mo.order?.couponDiscount + mo.order?.deliveryFee,
    "member total = subtotal − member discount − coupon + delivery",
  );

  const subsList = await (await customer.fetch("/api/subscriptions")).json();
  ok(subsList.subscriptions?.length > 0, "customer sees own subscription");
  const subId: string = subsList.subscriptions[0].id;

  const dupSub = await customer.fetch("/api/subscriptions", { method: "POST", body: JSON.stringify({ planId }) });
  ok(dupSub.status === 409 || dupSub.status === 503, "cannot double-subscribe while active");

  const crmSub = await (await admin.fetch("/api/admin/crm")).json();
  const crmRow = crmSub.customers.find((c: { id: string }) => c.id === crmMe.id);
  ok(crmRow?.subscriptionStatus === "ACTIVE" && crmRow?.planName === "E2E Gold", "CRM shows subscription status + plan");
  ok(!!crmRow?.renewsAt, "CRM shows renewal date");

  // Webhook must reject an unsigned/forged body.
  const badHook = await new Client().fetch("/api/webhooks/razorpay", {
    method: "POST",
    body: JSON.stringify({ event: "subscription.charged", payload: {} }),
  });
  ok(badHook.status === 400, "unsigned Razorpay webhook rejected → 400");

  const cancelled = await customer.fetch(`/api/subscriptions/${subId}/cancel`, { method: "POST" });
  ok(cancelled.status === 200, "customer cancels membership → 200");
  const afterCancel = await (await customer.fetch("/api/auth/me")).json();
  ok(afterCancel.membership?.active === false, "benefits stop after cancellation");

  // A plan with billing history must be hidden, not hard-deleted (keeps history intact).
  const planDel = await admin.fetch(`/api/plans/${planId}`, { method: "DELETE" });
  const pd = await planDel.json();
  ok(planDel.status === 200, `remove plan with history → 200 ${planDel.status !== 200 ? JSON.stringify(pd) : ""}`);
  ok(pd.deactivated === true && pd.plan?.active === false, "plan with subscriptions is hidden, not deleted");
  const afterDel = await (await new Client().fetch("/api/plans")).json();
  ok(!afterDel.plans.some((p: { id: string }) => p.id === planId), "hidden plan no longer offered publicly");

  // A brand-new plan with no subscribers is safe to hard-delete.
  const throwaway = await admin.fetch("/api/plans", { method: "POST", body: JSON.stringify({ name: "E2E Temp", price: 99, interval: "MONTHLY" }) });
  const tId = (await throwaway.json()).plan.id;
  const tDel = await admin.fetch(`/api/plans/${tId}`, { method: "DELETE" });
  ok(tDel.status === 200 && (await tDel.json()).ok === true, "unused plan is hard-deleted");

  // ---------- Pre-order: delivery date + time slots (#34) ----------
  section("Pre-order delivery scheduling");
  const avail = await (await new Client().fetch(`/api/delivery/availability?locationId=${locationId}`)).json();
  ok(Array.isArray(avail.days), "availability returns a list of days");
  ok(avail.days.length > 0, `${avail.days.length} delivery day(s) offered`);
  ok(typeof avail.cutoffMinutes === "number", `cut-off exposed (${avail.cutoffMinutes} min past midnight)`);
  const firstDay = avail.days[0];
  ok(firstDay.slots.length > 0, `first day has ${firstDay?.slots?.length} slot(s)`);

  // Same-day is only allowed before the cut-off.
  const todayOffered = avail.days.some((d: { isToday: boolean }) => d.isToday);
  ok(avail.cutoffPassed ? !todayOffered : true, avail.cutoffPassed ? "after cut-off: same-day withdrawn" : "before cut-off: same-day may be offered");

  // Scheduling is required once slots exist.
  const noSchedule = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, paymentMethod: "cod" }),
  });
  ok(noSchedule.status === 400, "order without a date/slot is rejected → 400");

  const badSlot = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, deliveryDate: firstDay.date, deliverySlotId: "does-not-exist", paymentMethod: "cod" }),
  });
  ok(badSlot.status === 409, "unknown slot rejected → 409");

  const pastDate = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, deliveryDate: "2020-01-01", deliverySlotId: firstDay.slots[0].id, paymentMethod: "cod" }),
  });
  ok(pastDate.status === 409, "past delivery date rejected → 409");

  const scheduled = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, deliveryDate: firstDay.date, deliverySlotId: firstDay.slots[0].id, paymentMethod: "cod" }),
  });
  const sch = await scheduled.json();
  ok(scheduled.status === 200, "scheduled order accepted");
  ok(String(sch.order?.deliveryDate ?? "").startsWith(firstDay.date), "order stores the chosen delivery date");
  ok(sch.order?.deliverySlotId === firstDay.slots[0].id, "order stores the chosen slot");

  // Admin closes that slot for that date; it must disappear and be refused.
  const blocked = await admin.fetch(`/api/slots/${firstDay.slots[0].id}`, { method: "PATCH", body: JSON.stringify({ block: { date: firstDay.date, reason: "capacity" } }) });
  ok(blocked.status === 200, "admin closes a slot for one date");
  const avail2 = await (await new Client().fetch(`/api/delivery/availability?locationId=${locationId}`)).json();
  const day2 = avail2.days.find((d: { date: string }) => d.date === firstDay.date);
  ok(!day2 || !day2.slots.some((sl: { id: string }) => sl.id === firstDay.slots[0].id), "closed slot no longer offered");
  const afterBlock = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, deliveryDate: firstDay.date, deliverySlotId: firstDay.slots[0].id, paymentMethod: "cod" }),
  });
  ok(afterBlock.status === 409, "ordering into a closed slot is refused → 409");

  const unblocked = await admin.fetch(`/api/slots/${firstDay.slots[0].id}`, { method: "PATCH", body: JSON.stringify({ unblock: { date: firstDay.date } }) });
  ok(unblocked.status === 200, "admin reopens the slot");

  const custSlot = await customer.fetch("/api/slots", { method: "POST", body: JSON.stringify({ label: "hack", startMinutes: 60, endMinutes: 120 }) });
  ok(custSlot.status === 403, "customers cannot create slots → 403");
  const badRange = await admin.fetch("/api/slots", { method: "POST", body: JSON.stringify({ label: "bad", startMinutes: 600, endMinutes: 500 }) });
  ok(badRange.status === 400, "end-before-start slot rejected → 400");

  // ---------- Cash on Delivery controls (#24 / #25) ----------
  section("Cash on Delivery controls");
  const codOff = await admin.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ codEnabled: false }) });
  ok(codOff.status === 200 && (await codOff.json()).codEnabled === false, "admin turns COD OFF");

  const pubSettings = await (await new Client().fetch("/api/settings")).json();
  ok(pubSettings.codEnabled === false, "checkout sees COD as unavailable");

  const codBlocked = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, deliveryDate: firstDay.date, deliverySlotId: firstDay.slots[0].id, paymentMethod: "cod" }),
  });
  ok(codBlocked.status === 403, "COD order rejected server-side while disabled → 403");

  const codOn = await admin.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ codEnabled: true, codConfirmAmount: 40 }) });
  const codOnJson = await codOn.json();
  ok(codOn.status === 200 && codOnJson.codEnabled === true && codOnJson.codConfirmAmount === 40, "admin re-enables COD with a Rs.40 confirmation amount");

  const codPartial = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, deliveryDate: firstDay.date, deliverySlotId: firstDay.slots[0].id, paymentMethod: "cod" }),
  });
  const cp = await codPartial.json();
  ok(codPartial.status === 200, "COD order with confirmation amount accepted");
  ok(cp.paymentMethod === "cod_confirm", "flow switches to online confirmation payment");
  ok(cp.codConfirmAmount === 40, "charges exactly the configured Rs.40 now");
  ok(cp.razorpay?.amount === 4000, "Razorpay is charged 4000 paise (Rs.40), not the full total");
  ok(cp.codBalanceDue === cp.order.total - 40, "balance due in cash = total - confirmation");
  ok(cp.order.status === "PENDING" && !cp.order.invoiceNo, "order waits for the confirmation payment before it is placed");

  const zeroConfirm = await admin.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ codConfirmAmount: 0 }) });
  ok(zeroConfirm.status === 200, "admin clears the confirmation amount");
  const plainCod = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, deliveryDate: firstDay.date, deliverySlotId: firstDay.slots[0].id, paymentMethod: "cod" }),
  });
  const pc = await plainCod.json();
  ok(plainCod.status === 200 && pc.paymentMethod === "cod", "plain COD still works when no confirmation amount is set");
  ok(!!pc.order.invoiceNo && pc.order.status === "PLACED", "plain COD is placed and invoiced immediately");

  const custSettings = await customer.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ codEnabled: false }) });
  ok(custSettings.status === 403, "customers cannot change COD settings → 403");

  // ---------- Uploads (menu photos + complaint attachments) ----------
  section("File uploads");
  // 1x1 transparent PNG
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const pngBlob = new Blob([new Uint8Array(PNG)], { type: "image/png" });

  const menuFd = new FormData();
  menuFd.append("kind", "menu");
  menuFd.append("file", pngBlob, "dish.png");
  const upMenu = await admin.fetchRaw("/api/uploads", { method: "POST", body: menuFd });
  const upMenuJson = await upMenu.json();
  ok(upMenu.status === 201, `admin uploads dish photo → 201 ${upMenu.status !== 201 ? JSON.stringify(upMenuJson) : ""}`);
  const menuUrl: string = upMenuJson.files?.[0]?.url ?? "";
  ok(/^\/api\/media\//.test(menuUrl), "upload returns a media URL");

  const publicImg = await new Client().fetch(menuUrl);
  ok(publicImg.status === 200 && publicImg.headers.get("content-type") === "image/png", "menu photo is publicly served");

  const custMenuFd = new FormData();
  custMenuFd.append("kind", "menu");
  custMenuFd.append("file", pngBlob, "x.png");
  const custMenuUp = await customer.fetchRaw("/api/uploads", { method: "POST", body: custMenuFd });
  ok(custMenuUp.status === 403, "customer cannot upload menu photos → 403");

  const badFd = new FormData();
  badFd.append("kind", "menu");
  badFd.append("file", new Blob([new Uint8Array([1, 2, 3])], { type: "application/zip" }), "bad.zip");
  const badUp = await admin.fetchRaw("/api/uploads", { method: "POST", body: badFd });
  ok(badUp.status === 415, "disallowed file type rejected → 415");

  // Attach a photo to a complaint, then check privacy.
  const tFd = new FormData();
  tFd.append("kind", "ticket");
  tFd.append("file", pngBlob, "evidence.png");
  const upTicket = await customer.fetchRaw("/api/uploads", { method: "POST", body: tFd });
  const ticketUrl: string = (await upTicket.json()).files?.[0]?.url ?? "";
  ok(upTicket.status === 201 && !!ticketUrl, "customer uploads complaint evidence → 201");

  const anonMedia = await new Client().fetch(ticketUrl);
  ok(anonMedia.status === 401, "complaint attachment is private to anonymous → 401");

  const tWithFile = await customer.fetch("/api/tickets", {
    method: "POST",
    body: JSON.stringify({ category: "Delivery Issue", subject: "Attachment test", body: "Photo attached.", attachments: [ticketUrl] }),
  });
  const twf = await tWithFile.json();
  ok(tWithFile.status === 201, "complaint created with attachment");
  ok(twf.ticket?.messages?.[0]?.attachments?.[0] === ticketUrl, "attachment stored on the message");

  const ownerMedia = await customer.fetch(ticketUrl);
  ok(ownerMedia.status === 200, "owner can open their own attachment");
  const staffMedia = await admin.fetch(ticketUrl);
  ok(staffMedia.status === 200, "staff can open complaint attachments");

  // ---------- Ticket assignment ----------
  section("Ticket assignment");
  const staffList = await (await admin.fetch("/api/staff")).json();
  const assignee = staffList.staff?.[0];
  ok(!!assignee, "kitchen staff available to assign");
  const assign = await admin.fetch(`/api/tickets/${ticketId}`, { method: "PATCH", body: JSON.stringify({ assignedToId: assignee.id }) });
  ok(assign.status === 200 && (await assign.json()).ticket?.assignedToId === assignee.id, "admin assigns ticket to staff");
  const custAssign = await customer.fetch(`/api/tickets/${ticketId}`, { method: "PATCH", body: JSON.stringify({ assignedToId: assignee.id }) });
  ok(custAssign.status === 403, "customer cannot assign tickets → 403");

  // ---------- Reports: Excel / CSV / PDF ----------
  section("Reports & exports");
  for (const t of ["orders", "invoices", "customers", "subscriptions", "complaints", "analytics", "menu", "coupons"]) {
    const xr = await admin.fetch(`/api/admin/export?type=${t}&format=xlsx`);
    const ct = xr.headers.get("content-type") || "";
    ok(xr.status === 200 && ct.includes("spreadsheetml"), `${t}: Excel export → 200 xlsx`);
  }
  const xlsxBody = await (await admin.fetch("/api/admin/export?type=orders&format=xlsx")).arrayBuffer();
  const sig = Buffer.from(xlsxBody.slice(0, 2)).toString("hex");
  ok(sig === "504b" && xlsxBody.byteLength > 1000, `xlsx is a real workbook (${xlsxBody.byteLength} bytes)`);

  const csvRes = await admin.fetch("/api/admin/export?type=invoices&format=csv");
  const csvText = await csvRes.text();
  ok(csvRes.status === 200 && csvText.includes("Invoice"), "CSV export returns data");
  ok((csvRes.headers.get("content-disposition") || "").includes(".csv"), "CSV downloads as a file");

  const badReport = await admin.fetch("/api/admin/export?type=nonsense&format=csv");
  ok(badReport.status === 400, "unknown report type → 400");
  const custReport = await customer.fetch("/api/admin/export?type=orders&format=csv");
  ok(custReport.status === 403, "exports are admin-only → 403");

  const pdfView = await admin.fetch("/admin/reports/analytics");
  ok(pdfView.status === 200, "PDF/print report view renders (analytics)");
  const repShare = shareOf(await pdfView.text());
  const repExpires = Number(repShare.searchParams.get("e")) * 1000 - Date.now();
  ok(repShare.pathname === "/s/report/analytics" && repExpires > 6.9 * 86_400_000 && repExpires < 7.1 * 86_400_000, "a report has a Share button whose link expires after 7 days");
  const sharedRep = await new Client().fetch(pathOf(repShare));
  const sharedRepHtml = await sharedRep.text();
  ok(sharedRep.status === 200 && !sharedRepHtml.includes("Back to admin") && sharedRepHtml.includes(pathOf(repShare).replace(/&/g, "&amp;")), "anyone with the report link views it without logging in — and re-sharing passes on the same link");
  const longer = new URL(repShare);
  longer.searchParams.set("e", String(Number(repShare.searchParams.get("e")) + 86_400));
  ok(await refused(pathOf(longer)), "the expiry can't be pushed back by editing the link");
  ok(await refused(`/s/report/orders${repShare.search}`), "…nor the link used for another report");

  // Subscription charges must surface in Accounts as "Subscription".
  const accWithSubs = await (await admin.fetch("/api/admin/accounts")).json();
  ok(
    accWithSubs.invoices.some((i: { paymentType: string }) => i.paymentType === "Subscription"),
    "membership charges appear in Accounts as Subscription",
  );

  // ---------- Automated meal-plan ordering (#29-#32) ----------
  section("Meal plans: automated daily orders");
  const today = new Date().toISOString().slice(0, 10);
  const allDays = [0, 1, 2, 3, 4, 5, 6];

  const mealPlanRes = await admin.fetch("/api/plans", {
    method: "POST",
    body: JSON.stringify({
      name: "E2E Veg Meal Plan",
      description: "Daily veg meal",
      price: 2400,
      interval: "MONTHLY",
      kind: "MEAL",
      serviceDays: allDays, // every day, so the test is not weekday-dependent
      durationDays: 30,
      mealItems: [{ menuItemId: menu[1].id, qty: 1 }],
      active: true,
    }),
  });
  const mealPlan = (await mealPlanRes.json()).plan;
  ok(mealPlanRes.status === 201, "admin creates an auto-ordering meal plan → 201");
  ok(mealPlan?.kind === "MEAL" && mealPlan?.mealItems?.length === 1, "plan stores its dish list");

  const noDishes = await admin.fetch("/api/plans", {
    method: "POST",
    body: JSON.stringify({ name: "E2E Empty", price: 100, interval: "MONTHLY", kind: "MEAL", mealItems: [] }),
  });
  ok(noDishes.status === 400, "meal plan without dishes rejected → 400");

  const mealSubId = await activateMealPlanForTest(crmMe.id, mealPlan.id, locationId, sched.deliverySlotId, today, null);
  ok(!!mealSubId, "meal-plan subscription activated for the test customer");

  const gen1 = await admin.fetch(`/api/cron/meal-plans?date=${today}`, { method: "POST" });
  const g1 = await gen1.json();
  ok(gen1.status === 200, "generator runs → 200");
  ok(g1.created.length >= 1, `generated ${g1.created.length} meal order(s)`);

  const gen2 = await admin.fetch(`/api/cron/meal-plans?date=${today}`, { method: "POST" });
  const g2 = await gen2.json();
  ok(g2.created.length === 0, "second run creates nothing (no duplicate for the same day)");
  ok(g2.skipped.some((x: { reason: string }) => x.reason === "already generated"), "duplicate is explicitly skipped");

  const allOrders = await (await admin.fetch("/api/orders")).json();
  const autoOrder = allOrders.orders.find((o: { subscriptionId?: string | null }) => o.subscriptionId === mealSubId);
  ok(!!autoOrder, "generated order is visible on the Orders board");
  ok(autoOrder?.source === "subscription", "order is tagged as a subscription order");
  ok(autoOrder?.status === "PLACED" && !!autoOrder?.invoiceNo, "auto order is placed and invoiced for the kitchen");
  ok(autoOrder?.total === 0 && autoOrder?.paymentStatus === "PAID", "auto order is prepaid (zero balance)");
  ok(autoOrder?.discountTotal === 0, "prepaid meal is not recorded as a discount (keeps discount reports honest)");

  // Prepaid zero-value orders must not distort the sales figures.
  const anaWith = await (await admin.fetch("/api/admin/analytics?range=daily")).json();
  ok(
    !anaWith.series.some((b: { orders: number; revenue: number }) => b.orders > 0 && b.revenue === 0) || anaWith.summary.avgOrder > 0,
    "analytics average order value is not dragged to zero by prepaid meals",
  );
  ok(String(autoOrder?.deliveryDate ?? "").startsWith(today), "auto order carries the service date");

  // Lifecycle: a cancelled subscription stops generating.
  const cancelSub = await admin.fetch(`/api/subscriptions/${mealSubId}/cancel`, { method: "POST" });
  ok(cancelSub.status === 200, "admin cancels the meal subscription");
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const gen3 = await admin.fetch(`/api/cron/meal-plans?date=${tomorrow}`, { method: "POST" });
  const g3 = await gen3.json();
  ok(g3.created.length === 0, "cancelled subscription generates no further orders");

  // Non-service days are respected.
  const mealSubId2 = await activateMealPlanForTest(crmMe.id, mealPlan.id, locationId, sched.deliverySlotId, today, null);
  ok(!!mealSubId2, "second meal subscription activated");
  const onlyOneDay = await admin.fetch(`/api/plans/${mealPlan.id}`, { method: "PATCH", body: JSON.stringify({ serviceDays: [] }) });
  ok(onlyOneDay.status === 200, "admin clears the plan's service days");
  const dayAfter = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const gen4 = await admin.fetch(`/api/cron/meal-plans?date=${dayAfter}`, { method: "POST" });
  const g4 = await gen4.json();
  ok(g4.created.length === 0, "no orders on a non-service day");
  ok(g4.skipped.some((x: { reason: string }) => x.reason === "not a service day"), "non-service day is the recorded reason");

  // A closed store pauses the automatic run, but an admin can still override.
  const closeForMeals = await admin.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ acceptingOrders: false }) });
  ok(closeForMeals.status === 200, "store closed for the holiday test");
  const mealSubId3 = await activateMealPlanForTest(crmMe.id, mealPlan.id, locationId, sched.deliverySlotId, today, null);
  ok(!!mealSubId3, "third meal subscription activated");
  await admin.fetch(`/api/plans/${mealPlan.id}`, { method: "PATCH", body: JSON.stringify({ serviceDays: allDays }) });

  // Customer-side validation of meal-plan delivery details (runs before any billing).
  const subscribeMeal = (extra: Record<string, unknown>) =>
    customer.fetch("/api/subscriptions", { method: "POST", body: JSON.stringify({ planId: mealPlan.id, ...extra }) });
  const noLoc = await subscribeMeal({});
  ok(noLoc.status === 400 && /delivered/.test((await noLoc.json()).error), "meal plan without a delivery area → 400");
  const badLoc = await subscribeMeal({ deliveryLocationId: "nope" });
  ok(badLoc.status === 400, "meal plan with an unknown delivery area → 400");
  const badMealSlot = await subscribeMeal({ deliveryLocationId: locationId, deliverySlotId: "nope" });
  ok(badMealSlot.status === 400, "meal plan with an unknown delivery time → 400");
  const pastStart = await subscribeMeal({ deliveryLocationId: locationId, startDate: "2020-01-01" });
  ok(pastStart.status === 400, "meal plan starting in the past → 400");
  const validMeal = await subscribeMeal({ deliveryLocationId: locationId, deliverySlotId: sched.deliverySlotId, startDate: tomorrow });
  ok([409, 503].includes(validMeal.status), "valid meal details pass validation (then blocked only by the existing membership)");
  await admin.fetch(`/api/plans/${planId}`, { method: "PATCH", body: JSON.stringify({ active: true }) });
  const discountIgnoresLoc = await customer.fetch("/api/subscriptions", {
    method: "POST",
    body: JSON.stringify({ planId, deliveryLocationId: "nope" }),
  });
  ok([409, 503].includes(discountIgnoresLoc.status), "discount plans ignore delivery fields instead of rejecting them");
  await admin.fetch(`/api/plans/${planId}`, { method: "PATCH", body: JSON.stringify({ active: false }) });

  const closedRun = await admin.fetch(`/api/cron/meal-plans?date=${dayAfter}`, { method: "POST" });
  const cr = await closedRun.json();
  ok(cr.storeClosed === true, "closed store holds back the scheduled generation");
  ok(cr.created.length === 0, "no meal orders created while the store is closed");

  const forcedRun = await admin.fetch(`/api/cron/meal-plans?date=${dayAfter}&force=1`, { method: "POST" });
  const fr = await forcedRun.json();
  ok(!fr.storeClosed && fr.created.length >= 1, "admin can generate anyway for prepaid subscribers");

  await admin.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ acceptingOrders: true }) });

  const anonCron = await new Client().fetch("/api/cron/meal-plans", { method: "POST" });
  ok(anonCron.status === 401, "generator is not publicly triggerable → 401");
  const custCron = await customer.fetch("/api/cron/meal-plans", { method: "POST" });
  ok(custCron.status === 401, "customers cannot trigger the generator → 401");

  // ---------- New-order alerts + sound (#48–#51) ----------
  section("New-order alerts and sound");
  const anonAlerts = await new Client().fetch("/api/orders/alerts");
  ok(anonAlerts.status === 401, "alert feed needs a login → 401");
  const custAlerts = await customer.fetch("/api/orders/alerts");
  ok(custAlerts.status === 403, "customers cannot read the alert feed → 403");
  const base = await kitchen.fetch("/api/orders/alerts");
  const baseJ = await base.json();
  ok(base.status === 200 && baseJ.baseline === true && !!baseJ.now, "kitchen starts listening (baseline + server clock)");

  const since = baseJ.now as string;
  const alertCod = await (
    await customer.fetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({ items: [{ id: menu[0].id, qty: 2 }], name: "Alert Test", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "cod" }),
    })
  ).json();
  const feed1 = await (await kitchen.fetch(`/api/orders/alerts?since=${encodeURIComponent(since)}`)).json();
  const hit = feed1.orders.find((o: { id: string }) => o.id === alertCod.order.id);
  ok(!!hit, "a newly placed COD order appears in the alert feed");
  ok(
    hit?.customerName === "Alert Test" && hit?.items?.[0]?.qty === 2 && !!hit?.deliveryLocation?.name && !!hit?.placedAt,
    "alert carries customer, items, delivery location and placed time",
  );

  const rzpAlert = await (
    await customer.fetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "Alert Online", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "razorpay" }),
    })
  ).json();
  const feed2 = await (await kitchen.fetch(`/api/orders/alerts?since=${encodeURIComponent(since)}`)).json();
  ok(!feed2.orders.some((o: { id: string }) => o.id === rzpAlert.order.id), "an unpaid online checkout does not alert");
  const alertPay = "pay_alert_" + crypto.randomBytes(5).toString("hex");
  await customer.fetch("/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: rzpAlert.razorpay.orderId, razorpay_payment_id: alertPay, razorpay_signature: sign(rzpAlert.razorpay.orderId, alertPay) }),
  });
  const feed3 = await (await kitchen.fetch(`/api/orders/alerts?since=${encodeURIComponent(since)}`)).json();
  ok(feed3.orders.some((o: { id: string }) => o.id === rzpAlert.order.id), "it alerts once the payment is verified");

  const dayFeed = await (await admin.fetch(`/api/orders/alerts?since=${encodeURIComponent(new Date(Date.now() - 86_400_000).toISOString())}`)).json();
  const boardAll = (await (await admin.fetch("/api/orders")).json()).orders as { id: string; source: string }[];
  const sourceOf = new Map(boardAll.map((o) => [o.id, o.source]));
  ok(
    dayFeed.orders.length > 0 && dayFeed.orders.every((o: { id: string }) => sourceOf.get(o.id) === "web"),
    "meal-plan and manual orders never trigger the new-order alert",
  );

  // Alert sound: uploaded by the admin, stored as-is, public for the customer chime.
  const wav = tinyWav();
  const soundFd = new FormData();
  soundFd.append("kind", "sound");
  soundFd.append("file", new Blob([wav], { type: "audio/wav" }), "ela-order.wav");
  const upSound = await admin.fetchRaw("/api/uploads", { method: "POST", body: soundFd });
  const upSoundJ = await upSound.json();
  ok(upSound.status === 201, `admin uploads the alert sound → 201 ${upSound.status !== 201 ? JSON.stringify(upSoundJ) : ""}`);
  const soundUrl: string = upSoundJ.files?.[0]?.url ?? "";

  const custSoundFd = new FormData();
  custSoundFd.append("kind", "sound");
  custSoundFd.append("file", new Blob([wav], { type: "audio/wav" }), "x.wav");
  ok((await customer.fetchRaw("/api/uploads", { method: "POST", body: custSoundFd })).status === 403, "customers cannot upload alert sounds → 403");
  const txtFd = new FormData();
  txtFd.append("kind", "sound");
  txtFd.append("file", new Blob([new Uint8Array([104, 105])], { type: "text/plain" }), "not-audio.txt");
  ok((await admin.fetchRaw("/api/uploads", { method: "POST", body: txtFd })).status === 415, "non-audio file rejected as a sound → 415");

  const setSound = await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ orderSoundUrl: soundUrl }) });
  const setSoundJ = await setSound.json();
  ok(setSound.status === 200 && setSoundJ.orderAlert?.customSound?.name === "ela-order.wav", "admin selects the uploaded sound");
  const kitchenCfg = await (await kitchen.fetch("/api/admin/settings")).json();
  ok(kitchenCfg.orderAlert?.soundUrl === soundUrl, "kitchen screens receive the new sound");
  const pubCfg = await (await new Client().fetch("/api/settings")).json();
  ok(pubCfg.orderSoundUrl === soundUrl, "the customer confirmation uses the same sound");

  const soundRes = await new Client().fetch(soundUrl);
  const soundBytes = new Uint8Array(await soundRes.arrayBuffer());
  ok(
    soundRes.status === 200 && soundRes.headers.get("content-type") === "audio/wav" && soundBytes.length === wav.length && soundBytes.every((b, i) => b === wav[i]),
    "sound is served publicly, byte-for-byte as uploaded",
  );
  const ranged = await new Client().fetch(soundUrl, { headers: { range: "bytes=0-3" } });
  ok(
    ranged.status === 206 && ranged.headers.get("content-range") === `bytes 0-3/${wav.length}` && (await ranged.arrayBuffer()).byteLength === 4,
    "byte ranges supported (needed for iPhone Safari playback)",
  );

  const wrongKind = await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ orderSoundUrl: menuUrl }) });
  ok(wrongKind.status === 400, "an image cannot be chosen as the alert sound → 400");
  const tooShort = await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ orderAlertSeconds: 1 }) });
  ok(tooShort.status === 400, "alert duration below 3s rejected");
  const secs = await (await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ orderAlertSeconds: 12 }) })).json();
  ok(secs.orderAlert?.seconds === 12, "admin sets how long the full-screen alert stays up");
  const kSound = await kitchen.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ orderSoundUrl: null }) });
  ok(kSound.status === 403, "kitchen cannot change the alert sound → 403");

  const reset = await (await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ orderSoundUrl: null }) })).json();
  ok(reset.orderAlert?.customSound === null && reset.orderAlert?.soundUrl === "/sounds/order-chime.wav", "reset to the built-in chime");
  const chime = await new Client().fetch("/sounds/order-chime.wav");
  ok(chime.status === 200 && (chime.headers.get("content-type") || "").includes("audio"), "built-in chime is served");
  const pubCfg2 = await (await new Client().fetch("/api/settings")).json();
  ok(pubCfg2.orderSoundUrl === "/sounds/order-chime.wav", "customer confirmation falls back to the chime too");
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ orderAlertSeconds: 8 }) }); // leave the default

  // ---------- WhatsApp order updates + log (#45/#46) ----------
  section("WhatsApp order updates and log");
  type Note = { id: string; orderId: string; toStatus: string; fromStatus: string | null; status: string; messageType: string | null; templateName: string | null; waMessageId: string | null; deliveryStatus: string | null; error: string | null; attempts: number; body: string; response: unknown };
  const notesFor = async (orderId: string): Promise<Note[]> => (await (await admin.fetch(`/api/admin/notifications?orderId=${orderId}`)).json()).notifications;
  const noteFor = (orderId: string, to: string) => waitFor(async () => (await notesFor(orderId)).find((n) => n.toStatus === to && n.status !== "PENDING"));
  const placeCod = async (qty = 1) =>
    (
      await (
        await customer.fetch("/api/orders", {
          method: "POST",
          body: JSON.stringify({ items: [{ id: menu[0].id, qty }], name: "E2E Customer", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "cod" }),
        })
      ).json()
    ).order as { id: string; invoiceNo: string };
  const setStatus = (id: string, status: string) => kitchen.fetch(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) });

  const waCfg = (await (await admin.fetch("/api/admin/settings")).json()).notify;
  ok(waCfg?.configured === true && waCfg.statuses.length === 5, "WhatsApp is connected (test stand-in) with all five updates on");

  wa.mode = "ok";
  const nOrder = await placeCod();
  const placedNote = await noteFor(nOrder.id, "PLACED");
  ok(placedNote?.status === "SENT" && !!placedNote.waMessageId && placedNote.messageType === "text", "placing an order sends the 'confirmed' update (logged as sent)");
  const placedCall = wa.calls.find((c) => c.body.text?.body?.includes(nOrder.id.slice(-6).toUpperCase()));
  ok(!!placedCall && placedCall.body.to === "91" + phone && /Order confirmed/.test(placedCall.body.text?.body ?? ""), "it goes to the customer's own WhatsApp number");

  const prep = await setStatus(nOrder.id, "PREPARING");
  ok(prep.status === 200, "kitchen moves the order to Preparing");
  const prepNote = await noteFor(nOrder.id, "PREPARING");
  ok(prepNote?.status === "SENT" && prepNote.fromStatus === "PLACED", "status change triggers an update, recording previous → new status");
  ok(Array.isArray(prepNote?.response) && (prepNote?.response as unknown[]).length === 1, "the WhatsApp API response is stored");

  const sameAgain2 = await setStatus(nOrder.id, "PREPARING");
  await sleep(600);
  ok(sameAgain2.status === 200 && (await notesFor(nOrder.id)).filter((n) => n.toStatus === "PREPARING").length === 1, "no message when the status did not actually change");

  // Webhook: verification handshake + signed delivery receipts.
  const verifyOk = await new Client().fetch(`/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${WA_VERIFY_TOKEN}&hub.challenge=12345`);
  ok(verifyOk.status === 200 && (await verifyOk.text()) === "12345", "webhook verification handshake answers Meta's challenge");
  const verifyBad = await new Client().fetch(`/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`);
  ok(verifyBad.status === 403, "wrong verify token → 403");
  const receipt = (status: string, id: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ id: "WABA", changes: [{ field: "messages", value: { messaging_product: "whatsapp", statuses: [{ id, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: "91" + phone, ...extra }] } }] }],
    });
  const postHook = (raw: string, sig?: string) =>
    new Client().fetch("/api/webhooks/whatsapp", { method: "POST", body: raw, headers: sig ? { "x-hub-signature-256": sig } : {} });
  const unsigned = await postHook(receipt("delivered", prepNote!.waMessageId!));
  ok(unsigned.status === 401, "unsigned webhook events are rejected → 401");
  const forged = await postHook(receipt("delivered", prepNote!.waMessageId!), "sha256=" + "0".repeat(64));
  ok(forged.status === 401, "wrongly signed webhook events are rejected → 401");
  const dRaw = receipt("delivered", prepNote!.waMessageId!);
  const delivered = await postHook(dRaw, waSign(dRaw));
  ok(delivered.status === 200 && (await delivered.json()).receipts === 1, "signed 'delivered' receipt accepted");
  const rRaw = receipt("read", prepNote!.waMessageId!);
  await postHook(rRaw, waSign(rRaw));
  const lateRaw = receipt("delivered", prepNote!.waMessageId!);
  await postHook(lateRaw, waSign(lateRaw));
  const readNote = (await notesFor(nOrder.id)).find((n) => n.toStatus === "PREPARING");
  ok(readNote?.deliveryStatus === "read", "delivery → read receipts recorded (a late 'delivered' does not undo 'read')");

  // A failed message never rolls the order back; it is logged for follow-up.
  wa.mode = "fail-auth";
  const out = await setStatus(nOrder.id, "OUT_FOR_DELIVERY");
  ok(out.status === 200 && (await out.json()).order?.status === "OUT_FOR_DELIVERY", "status still changes when WhatsApp is down");
  const failedNote = await noteFor(nOrder.id, "OUT_FOR_DELIVERY");
  ok(failedNote?.status === "FAILED" && /access token/i.test(failedNote.error || ""), `failure logged with a reason staff can act on ("${failedNote?.error?.slice(0, 48)}…")`);
  const orderAfterFail = await (await admin.fetch(`/api/orders/${nOrder.id}`)).json();
  ok(orderAfterFail.order?.status === "OUT_FOR_DELIVERY", "order remains Out for delivery after the failed message");
  const failedList = await (await admin.fetch("/api/admin/notifications?status=FAILED")).json();
  ok(failedList.failed24h >= 1 && failedList.notifications.some((n: Note) => n.id === failedNote?.id), "failed updates are listed for admin follow-up");
  const boardNow = (await (await kitchen.fetch("/api/orders")).json()).orders.find((o: { id: string }) => o.id === nOrder.id);
  ok(boardNow?.notifications?.[0]?.status === "FAILED", "the Orders board shows the failed update on the order");
  const custOrders = (await (await customer.fetch("/api/orders")).json()).orders.find((o: { id: string }) => o.id === nOrder.id);
  ok(custOrders && custOrders.notifications === undefined, "customers never see the internal message log");

  wa.mode = "ok";
  const retried = await kitchen.fetch(`/api/admin/notifications/${failedNote!.id}/retry`, { method: "POST" });
  const retriedJ = await retried.json();
  ok(retried.status === 200 && retriedJ.notification?.status === "SENT" && retriedJ.notification.attempts === 2, "retry sends it once WhatsApp is back (2 attempts recorded)");
  const retryAgain = await admin.fetch(`/api/admin/notifications/${failedNote!.id}/retry`, { method: "POST" });
  ok(retryAgain.status === 409, "an update that was sent cannot be sent twice → 409");

  const fRaw = receipt("failed", retriedJ.notification.waMessageId, { errors: [{ code: 131026, title: "Message undeliverable" }] });
  await postHook(fRaw, waSign(fRaw));
  const undeliv = (await notesFor(nOrder.id)).find((n) => n.id === failedNote!.id);
  ok(undeliv?.status === "FAILED" && undeliv.deliveryStatus === "failed" && /131026/.test(undeliv.error || ""), "a 'failed' delivery receipt flags the update for follow-up");

  // Admin controls: which statuses notify, and their wording.
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ notifyStatuses: ["PLACED", "PREPARING", "OUT_FOR_DELIVERY", "CANCELLED"] }) });
  await setStatus(nOrder.id, "DELIVERED");
  await sleep(900);
  ok(!(await notesFor(nOrder.id)).some((n) => n.toStatus === "DELIVERED"), "a status switched off in Settings sends nothing");
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ notifyStatuses: ["PLACED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] }) });

  const custom = await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ notifyMessages: { PREPARING: "Hi {name}! {order} is on the stove ({total})." } }) });
  ok(custom.status === 200 && (await custom.json()).notify.custom.PREPARING?.includes("on the stove"), "admin saves custom wording");
  const o2 = await placeCod(2);
  await noteFor(o2.id, "PLACED");
  await setStatus(o2.id, "PREPARING");
  const customNote = await noteFor(o2.id, "PREPARING");
  ok(customNote?.body === `Hi E2E! #${o2.id.slice(-6).toUpperCase()} is on the stove (₹${(await (await admin.fetch(`/api/orders/${o2.id}`)).json()).order.total.toLocaleString("en-IN")}).`, `custom wording with details filled in ("${customNote?.body}")`);
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ notifyMessages: { PREPARING: null } }) });

  const badTpl = await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ waStatusTemplate: "Order Update!" }) });
  ok(badTpl.status === 400, "invalid template name rejected → 400");
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ waStatusTemplate: "order_status_update", waStatusTemplateLang: "en" }) });
  wa.calls.length = 0;
  await setStatus(o2.id, "OUT_FOR_DELIVERY");
  const tplNote = await noteFor(o2.id, "OUT_FOR_DELIVERY");
  const tplCall = wa.calls.find((c) => c.body.type === "template");
  const tplParams = tplCall?.body.template?.components?.[0]?.parameters?.map((x) => x.text) ?? [];
  ok(tplNote?.messageType === "template" && tplNote.templateName === "order_status_update", "with a template configured, the approved template is used");
  ok(tplParams[0] === "E2E" && tplParams[1] === `#${o2.id.slice(-6).toUpperCase()}` && !!tplParams[2] && !tplParams[2].includes("\n"), "template gets name, order number and a one-line message");

  wa.mode = "fail-template";
  await setStatus(o2.id, "DELIVERED");
  const fbNote = await noteFor(o2.id, "DELIVERED");
  ok(fbNote?.status === "SENT" && fbNote.messageType === "text" && (fbNote.response as unknown[]).length === 2, "if the template is rejected, it falls back to a plain message (both attempts logged)");
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ waStatusTemplate: null }) });

  wa.mode = "fail-window";
  const o3 = await placeCod();
  const windowNote = await noteFor(o3.id, "PLACED");
  ok(windowNote?.status === "FAILED" && /24 hours/.test(windowNote.error || ""), "outside the 24-hour window (no template) the reason is explained");
  wa.mode = "ok";

  const custLog = await customer.fetch("/api/admin/notifications");
  ok(custLog.status === 403, "customers cannot read the message log → 403");

  // Payment callbacks are idempotent: a repeated verify must not reset or re-notify.
  const pay = await (
    await customer.fetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "E2E Customer", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "razorpay" }),
    })
  ).json();
  const payId = "pay_idem_" + crypto.randomBytes(5).toString("hex");
  const verifyBody = JSON.stringify({ razorpay_order_id: pay.razorpay.orderId, razorpay_payment_id: payId, razorpay_signature: sign(pay.razorpay.orderId, payId) });
  const v1 = await customer.fetch("/api/payments/verify", { method: "POST", body: verifyBody });
  ok(v1.status === 200, "payment verified");
  await noteFor(pay.order.id, "PLACED");
  await setStatus(pay.order.id, "PREPARING");
  const v2 = await customer.fetch("/api/payments/verify", { method: "POST", body: verifyBody });
  const v2j = await v2.json();
  ok(v2.status === 200 && v2j.alreadyVerified === true, "a repeated payment callback is acknowledged");
  const afterRepeat = await (await admin.fetch(`/api/orders/${pay.order.id}`)).json();
  ok(afterRepeat.order?.status === "PREPARING", "…without moving the order back to Confirmed");
  await sleep(600);
  ok((await notesFor(pay.order.id)).filter((n) => n.toStatus === "PLACED").length === 1, "…and without messaging the customer twice");
  const forgedPay = await customer.fetch("/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: pay.razorpay.orderId, razorpay_payment_id: payId, razorpay_signature: "bad" }),
  });
  const afterForged = await (await admin.fetch(`/api/orders/${pay.order.id}`)).json();
  ok(forgedPay.status === 400 && afterForged.order?.paymentStatus === "PAID", "a bad signature can no longer mark a paid order as failed");

  // ---------- WhatsApp chat with AI / human handling (#39–#44) ----------
  section("WhatsApp chat: inbox, AI and human handling");
  const custPhone = "91" + phone;
  let inboundSeq = 0;
  const inbound = (from: string, text: string, opts: { id?: string; name?: string } = {}) => {
    const raw = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "WABA",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: { display_phone_number: "917907577979", phone_number_id: "100200300" },
                contacts: [{ profile: { name: opts.name ?? "Anjali WA" }, wa_id: from }],
                messages: [{ from, id: opts.id ?? `wamid.IN${Date.now()}${inboundSeq++}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
              },
            },
          ],
        },
      ],
    });
    return postHook(raw, waSign(raw));
  };
  type Conv = { id: string; phone: string; customerId: string | null; mode: string; state: string; unreadCount: number; attentionReason: string | null; handledByLabel: string | null; profileName: string | null };
  type ChatMsg = { id: string; sender: string; direction: string; body: string; status: string | null; waMessageId: string | null; staffLabel: string | null };
  const listConvs = async (qs = "") => (await (await admin.fetch(`/api/admin/whatsapp/conversations${qs}`)).json()) as { conversations: Conv[]; counts: Record<string, number> };
  const convByPhone = async (p: string) => (await listConvs()).conversations.find((c) => c.phone === p);
  const detail = async (id: string) =>
    (await (await admin.fetch(`/api/admin/whatsapp/conversations/${id}`)).json()) as {
      conversation: Conv;
      messages: ChatMsg[];
      events: { actorType: string; toMode: string; toState: string; reason: string | null }[];
      updates: { toStatus: string }[];
      context: { customer: { name: string } | null; orders: { ref: string }[] };
      replyWindow: { open: boolean };
    };
  const aiMsgs = async (id: string) => (await detail(id)).messages.filter((m) => m.sender === "AI");
  const convAction = (id: string, action: string, body?: unknown) =>
    admin.fetch(`/api/admin/whatsapp/conversations/${id}/${action}`, { method: "POST", body: body ? JSON.stringify(body) : undefined });
  const lastPrompt = () => ai.calls[ai.calls.length - 1]?.body.messages ?? [];

  // Access: the inbox is admin-only.
  ok((await new Client().fetch("/api/admin/whatsapp/conversations")).status === 401, "inbox needs a login → 401");
  ok((await customer.fetch("/api/admin/whatsapp/conversations")).status === 403, "customers cannot open the inbox → 403");
  ok((await kitchen.fetch("/api/admin/whatsapp/conversations")).status === 403, "kitchen staff cannot open the inbox → 403");

  // A second customer, so privacy can be checked.
  const phone2 = "8" + String(Date.now()).slice(-9);
  await new Client().fetch("/api/auth/otp/request", { method: "POST", body: JSON.stringify({ phone: phone2, mode: "signup" }) });
  const other = new Client();
  await other.fetch("/api/auth/otp/verify", { method: "POST", body: JSON.stringify({ phone: phone2, code: await readOtp("91" + phone2), name: "Zara Other" }) });
  const otherOrder = (
    await (
      await other.fetch("/api/orders", {
        method: "POST",
        body: JSON.stringify({ items: [{ id: menu[0].id, qty: 1 }], name: "Zara Other", phone: "+91" + phone2, deliveryLocationId: locationId, ...sched, paymentMethod: "cod" }),
      })
    ).json()
  ).order as { id: string };

  // AI off (the default): the message waits for a person.
  const firstId = `wamid.FIRST${Date.now()}`;
  const in1 = await inbound(custPhone, "Hi, is the Kerala meal available today?", { id: firstId });
  ok(in1.status === 200 && (await in1.json()).messages === 1, "incoming WhatsApp message accepted (signed webhook)");
  const conv = await waitFor(async () => {
    const c = await convByPhone(custPhone);
    return c?.state === "REQUIRES_ATTENTION" ? c : null;
  });
  ok(!!conv && conv.customerId === crmMe.id, "conversation created and linked to the right CRM customer");
  ok(conv?.unreadCount === 1 && conv.profileName === "Anjali WA", "shows as unread, with the WhatsApp profile name");
  ok(!!conv?.attentionReason && /turned off/i.test(conv.attentionReason), "with the AI off, it is flagged Requires attention");
  const dupeIn = await inbound(custPhone, "Hi, is the Kerala meal available today?", { id: firstId });
  ok((await dupeIn.json()).messages === 0 && (await detail(conv!.id)).messages.length === 1, "a redelivered webhook message is stored only once");

  // AI settings: provider, encrypted key (never returned), test connection.
  const aiKey = "sk-e2e-" + crypto.randomBytes(16).toString("hex");
  const badKey = await admin.fetch("/api/admin/ai", { method: "PATCH", body: JSON.stringify({ openaiKey: "not-a-key" }) });
  ok(badKey.status === 400, "a malformed API key is rejected");
  ok((await kitchen.fetch("/api/admin/ai", { method: "PATCH", body: JSON.stringify({ provider: "OPENAI" }) })).status === 403, "only admins configure the AI → 403");
  const setAi = await admin.fetch("/api/admin/ai", {
    method: "PATCH",
    body: JSON.stringify({ provider: "OPENAI", openaiKey: aiKey, openaiModel: "gpt-4o-mini", openaiBaseUrl: `${STUB}/v1`, instructions: "Mention that Friday is fish day." }),
  });
  const setAiJ = await setAi.json();
  ok(setAi.status === 200 && setAiJ.provider === "OPENAI" && setAiJ.keySource === "admin", "admin selects OpenAI and saves the key");
  ok(!JSON.stringify(setAiJ).includes(aiKey) && setAiJ.keyHint === `${aiKey.slice(0, 7)}…${aiKey.slice(-4)}`, "the key is never sent back — only a hint");
  const aiRowRaw = await (async () => {
    const pc = new PrismaClient();
    try {
      return await pc.aiSetting.findUnique({ where: { id: 1 } });
    } finally {
      await pc.$disconnect();
    }
  })();
  ok(!!aiRowRaw?.openaiKeyEnc?.startsWith("v1:") && !aiRowRaw.openaiKeyEnc.includes(aiKey.slice(7)), "the key is stored encrypted in the database");
  const aiTest = await (await admin.fetch("/api/admin/ai/test", { method: "POST" })).json();
  ok(aiTest.ok === true && aiTest.provider === "OpenAI gpt-4o-mini", "Test connection reaches the provider");

  // The AI answers, using this customer's own data only.
  ai.calls.length = 0;
  await inbound(custPhone, "What does my last order have?");
  const firstAi = await waitFor(async () => {
    const m = await aiMsgs(conv!.id);
    return m.length >= 1 && m[0].status !== "sending" ? m : null;
  });
  ok(!!firstAi && firstAi[0].status === "sent" && !!firstAi[0].waMessageId, "the AI replies through WhatsApp");
  ok(wa.calls.some((c) => c.body.to === custPhone && c.body.text?.body?.startsWith("Thanks! (AI)")), "the reply goes to the customer's WhatsApp");
  const sys = lastPrompt()[0]?.content ?? "";
  ok(sys.includes(`#${nOrder.id.slice(-6).toUpperCase()}`) && sys.includes(menu[0].name), "the AI sees this customer's orders and the live menu");
  ok(sys.includes("Friday is fish day"), "the admin's extra guidance reaches the AI");
  ok(sys.includes(`Featured on our website as "Most Popular": ${fish.name}`) && sys.includes("Serves 1") && sys.includes("+91 90000 11111"), "the AI knows the featured dish, serving sizes and contact details from Admin → Website");
  ok(!sys.includes("Zara Other") && !sys.includes(phone2) && !sys.includes(otherOrder.id.slice(-6).toUpperCase()), "no other customer's data is ever in the AI's context");
  ok(lastPrompt().some((m) => m.role === "user" && m.content.includes("Kerala meal available")), "earlier messages are passed as conversation history");
  ok((await convByPhone(custPhone))?.state === "AI_HANDLING", "state returns to AI handling after a good reply");

  // Two quick messages get one reply.
  const before2 = (await aiMsgs(conv!.id)).length;
  await inbound(custPhone, "hello");
  await inbound(custPhone, "are you open today?");
  await waitFor(async () => ((await aiMsgs(conv!.id)).length > before2 ? true : null));
  await sleep(1200);
  ok((await aiMsgs(conv!.id)).length === before2 + 1, "a burst of messages gets a single AI reply");

  // The AI hands over when it should.
  await inbound(custPhone, "I want a refund, the payment went twice");
  const handed = await waitFor(async () => {
    const c = await convByPhone(custPhone);
    return c?.mode === "HUMAN" ? c : null;
  });
  ok(handed?.state === "REQUIRES_ATTENTION" && handed.attentionReason === "Refund request", "refund request → AI hands over (Human mode, Requires attention)");
  const handoffEvent = (await detail(conv!.id)).events.find((e) => e.actorType === "ai" && e.toMode === "HUMAN");
  ok(!!handoffEvent && handoffEvent.reason === "Refund request", "the hand-over is recorded in the handling history");

  const aiBeforeHuman = (await aiMsgs(conv!.id)).length;
  await inbound(custPhone, "hello?? anyone there");
  await sleep(1500);
  const humanNow = await convByPhone(custPhone);
  ok((await aiMsgs(conv!.id)).length === aiBeforeHuman, "in Human mode the AI stays silent");
  ok(humanNow?.state === "REQUIRES_ATTENTION" && (humanNow?.unreadCount ?? 0) > 0, "…and the new message waits, unread, for staff");

  // Staff take over and reply through WhatsApp.
  const take = await convAction(conv!.id, "takeover");
  const takeJ = await take.json();
  ok(take.status === 200 && takeJ.conversation.state === "HUMAN_HANDLING" && takeJ.conversation.handledByLabel === ADMIN_USER, "staff take over (Human handling, by name)");
  const staffMsg = await convAction(conv!.id, "messages", { body: "Sorry about that! I've checked and started your refund." });
  const staffJ = await staffMsg.json();
  ok(staffMsg.status === 200 && staffJ.message.sender === "STAFF" && staffJ.message.staffLabel === ADMIN_USER, "staff reply is sent and recorded as Staff");
  ok(wa.calls.some((c) => c.body.text?.body === "Sorry about that! I've checked and started your refund."), "…through the WhatsApp API");
  const afterStaff = await convByPhone(custPhone);
  ok(afterStaff?.state === "WAITING_CUSTOMER" && afterStaff.unreadCount === 0, "after replying: Waiting for customer, marked read");
  await inbound(custPhone, "thank you!");
  const replied = await waitFor(async () => {
    const c = await convByPhone(custPhone);
    return c?.state === "HUMAN_HANDLING" ? c : null;
  });
  ok(!!replied, "customer replies → back to Human handling (staff's turn)");

  // Switch back to AI: history is kept and used.
  const back = await convAction(conv!.id, "handback");
  ok(back.status === 200 && (await back.json()).conversation.mode === "AI", "switch back to AI");
  const aiSend = await convAction(conv!.id, "messages", { body: "should not send" });
  ok(aiSend.status === 409, "staff can't type over the AI — take over first → 409");
  ai.calls.length = 0;
  await inbound(custPhone, "When will my order arrive?");
  await waitFor(async () => (ai.calls.length ? true : null));
  await sleep(600);
  ok(lastPrompt().some((m) => m.role === "assistant" && m.content.includes("[Team member] Sorry about that")), "the AI resumes with the whole conversation, including what staff said");

  // Repeated switching keeps everything.
  const msgCount = (await detail(conv!.id)).messages.length;
  for (const a of ["takeover", "handback", "takeover", "handback"]) await convAction(conv!.id, a);
  const afterSwitch = await detail(conv!.id);
  ok(afterSwitch.messages.length === msgCount && afterSwitch.conversation.mode === "AI", "AI → Human → AI → Human → AI loses no messages");
  ok(afterSwitch.events.filter((e) => e.actorType === "staff").length >= 6, "every switch is in the handling history");

  // Safety net: clear complaints always reach a person, even if the model misses it.
  await inbound(custPhone, "my food was late and cold");
  const forced = await waitFor(async () => {
    const c = await convByPhone(custPhone);
    return c?.mode === "HUMAN" ? c : null;
  });
  ok(!!forced && forced.state === "REQUIRES_ATTENTION" && /late/.test(forced.attentionReason || ""), "a complaint the model didn't flag is still handed to a person");
  const holding = (await aiMsgs(conv!.id)).pop();
  ok(!!holding && /team/i.test(holding.body) && !holding.body.startsWith("Thanks! (AI)"), "…with a safe holding reply instead of the model's answer");

  // Ollama works the same way.
  await admin.fetch("/api/admin/ai", { method: "PATCH", body: JSON.stringify({ provider: "OLLAMA", ollamaUrl: STUB, ollamaModel: "llama3.1" }) });
  await convAction(conv!.id, "handback");
  ai.calls.length = 0;
  await inbound(custPhone, "Do you deliver to Kowdiar?");
  await waitFor(async () => (ai.calls.some((c) => c.url.startsWith("/api/chat")) ? true : null));
  const ollamaReply = await waitFor(async () => ((await aiMsgs(conv!.id)).some((m) => m.body.includes("Kowdiar")) ? true : null));
  ok(!!ollamaReply && ai.calls.some((c) => c.url.startsWith("/api/chat") && c.body.model === "llama3.1" && c.body.format === "json"), "switching the provider to Ollama needs no code change");

  // Provider down: flagged, nothing half-sent.
  ai.mode = "fail";
  const aiBeforeFail = (await aiMsgs(conv!.id)).length;
  await inbound(custPhone, "is the payasam sweet?");
  const down = await waitFor(async () => {
    const c = await convByPhone(custPhone);
    return c?.state === "REQUIRES_ATTENTION" ? c : null;
  });
  ok(!!down && /couldn't reply/.test(down.attentionReason || "") && (await aiMsgs(conv!.id)).length === aiBeforeFail, "if the AI provider fails, the chat is flagged for a person");
  ai.mode = "ok";

  // Numbers that never signed up still get help, with no customer data.
  const stranger = "919999" + String(Date.now()).slice(-6);
  ai.calls.length = 0;
  await inbound(stranger, "Hello, do you cater for weddings?", { name: "Stranger" });
  const strangerConv = await waitFor(async () => {
    const c = await convByPhone(stranger);
    return c && (await aiMsgs(c.id)).length ? c : null;
  });
  ok(!!strangerConv && strangerConv.customerId === null, "an unknown number gets its own conversation, not linked to anyone");
  const strangerSys = lastPrompt()[0]?.content ?? "";
  ok(/not a registered customer/.test(strangerSys) && !strangerSys.includes("E2E Customer") && !strangerSys.includes(nOrder.id.slice(-6).toUpperCase()), "…and the AI sees no customer's records for it");

  // Delivery receipts for chat replies.
  const lastAi = (await aiMsgs(conv!.id)).filter((m) => m.waMessageId).pop()!;
  const cr1 = receipt("delivered", lastAi.waMessageId!);
  await postHook(cr1, waSign(cr1));
  const cr2 = receipt("read", lastAi.waMessageId!);
  await postHook(cr2, waSign(cr2));
  ok((await detail(conv!.id)).messages.find((m) => m.id === lastAi.id)?.status === "read", "chat replies show delivered/read receipts");

  // Staff view: CRM context, order updates, search, filters, read.
  const d = await detail(conv!.id);
  ok(d.context.customer?.name === "E2E Customer" && d.context.orders.length > 0, "staff see the customer's profile and recent orders beside the chat");
  ok(d.updates.length > 0 && d.replyWindow.open === true, "…the order updates sent to this number, and the 24-hour reply window");
  ok((await listConvs("?q=Anjali")).conversations.some((c) => c.id === conv!.id), "search by WhatsApp name");
  ok((await listConvs(`?q=${phone.slice(-5)}`)).conversations.some((c) => c.id === conv!.id), "search by phone number");
  ok((await listConvs("?q=payasam")).conversations.some((c) => c.id === conv!.id), "search by message text");
  const attn = await listConvs("?filter=attention");
  ok(attn.conversations.every((c) => c.state === "REQUIRES_ATTENTION") && (attn.counts.REQUIRES_ATTENTION ?? 0) >= 1, "filter: Requires attention (with counts)");
  await convAction(conv!.id, "read");
  ok((await convByPhone(custPhone))?.unreadCount === 0, "opening the chat clears its unread count");

  // WhatsApp's 24-hour rule is respected.
  await convAction(conv!.id, "takeover");
  await (async () => {
    const pc = new PrismaClient();
    try {
      await pc.waConversation.update({ where: { id: conv!.id }, data: { lastInboundAt: new Date(Date.now() - 2 * 86_400_000) } });
    } finally {
      await pc.$disconnect();
    }
  })();
  const late = await convAction(conv!.id, "messages", { body: "Hello?" });
  ok(late.status === 409 && /24 hours/.test((await late.json()).error), "outside the 24-hour window staff are told why a reply can't be sent");

  const summary = await (await admin.fetch("/api/admin/whatsapp/summary")).json();
  ok(typeof summary.attention === "number" && typeof summary.unread === "number", "nav badge summary");
  const aiAudit = await (await admin.fetch("/api/admin/audit?action=ai.settings_updated&limit=5")).json();
  ok(aiAudit.total > 0 && !JSON.stringify(aiAudit.logs).includes(aiKey), "AI settings changes are audited without the key");
  const hand = await (await admin.fetch("/api/admin/audit?action=whatsapp.takeover&limit=1")).json();
  ok(hand.total > 0, "takeovers are audited");

  // ---------- Templates, quick replies, new chats, typing (#1/#2) ----------
  section("WhatsApp templates (quick reply), new chats and typing indicators");
  type Tpl = { id: string; name: string; status: string; sendable: boolean; unsupported: string | null; variables: { key: string }[] };
  type ConvT = Conv & { typing?: boolean };
  ok((await kitchen.fetch("/api/admin/whatsapp/templates")).status === 403, "only admins see WhatsApp templates → 403");
  ok((await kitchen.fetch("/api/admin/whatsapp/templates/sync", { method: "POST" })).status === 403, "…or sync them → 403");
  const syncRes = await admin.fetch("/api/admin/whatsapp/templates/sync", { method: "POST" });
  const syncJ = await syncRes.json();
  ok(syncRes.status === 200 && syncJ.total === 4 && syncJ.approved === 3, `templates sync from Meta across pages (${syncJ.total} found, ${syncJ.approved} approved)`);
  const tplAll = (await (await admin.fetch("/api/admin/whatsapp/templates")).json()).templates as Tpl[];
  const tplSend = (await (await admin.fetch("/api/admin/whatsapp/templates?sendable=1")).json()).templates as Tpl[];
  ok(tplSend.map((t) => t.name).sort().join() === "festive_offer,order_followup", "only approved templates with supported buttons are offered (pending and Flow ones are held back)");
  const festive = tplAll.find((t) => t.name === "festive_offer")!;
  ok(festive.variables.map((v) => v.key).join() === "header_media,body:first_name,body:discount,button:1,button:2", "every variable is found: header image, named fields, link ending, coupon code");
  ok(/flow/i.test(tplAll.find((t) => t.name === "survey_flow")?.unsupported || ""), "…and staff are told why a template can't be sent");
  const health = await (await admin.fetch("/api/admin/whatsapp/health")).json();
  ok(health.ok === true && health.quality === "GREEN" && health.limit === "TIER_2K", "the number's quality rating and daily messaging limit are shown");

  const followup = tplSend.find((t) => t.name === "order_followup")!;
  const missingVar = await convAction(conv!.id, "template", { templateId: followup.id, values: { "body:1": "Anjali" } });
  ok(missingVar.status === 400 && /Fill in/.test((await missingVar.json()).error), "a template with an empty variable isn't sent");
  const pendingTpl = tplAll.find((t) => t.name === "new_menu_pending")!;
  ok((await convAction(conv!.id, "template", { templateId: pendingTpl.id, values: {} })).status === 400, "a template still waiting for approval can't be sent");
  ok((await kitchen.fetch(`/api/admin/whatsapp/conversations/${conv!.id}/template`, { method: "POST", body: JSON.stringify({ templateId: followup.id, values: {} }) })).status === 403, "kitchen staff can't send templates → 403");
  const waBeforeTpl = wa.calls.length;
  const sentTpl = await convAction(conv!.id, "template", { templateId: followup.id, values: { "body:1": "Anjali", "body:2": "#A1B2C3" } });
  const sentTplJ = await sentTpl.json();
  ok(sentTpl.status === 200 && sentTplJ.message?.type === "template" && sentTplJ.message.body.includes("Hi Anjali, your order #A1B2C3 is ready."), "Quick reply sends an approved template even though the 24-hour window is closed");
  const quickTplCall = wa.calls.slice(waBeforeTpl).find((c) => c.body.type === "template");
  ok(quickTplCall?.body.template?.name === "order_followup" && JSON.stringify(quickTplCall.body.template?.components).includes('"text":"#A1B2C3"'), "…in WhatsApp's template format, variables in order");
  ok((await detail(conv!.id)).conversation.state === "WAITING_CUSTOMER", "after the template the chat waits for the customer");

  const festiveValues = { header_media: "https://example.com/onam.jpg", "body:first_name": "Anjali", "body:discount": "20%", "button:1": "menu", "button:2": "FEST20" };
  const badMedia = await convAction(conv!.id, "template", { templateId: festive.id, values: { ...festiveValues, header_media: "http://example.com/x.jpg" } });
  ok(badMedia.status === 400, "a header image must be a public https link");
  const festiveSend = await convAction(conv!.id, "template", { templateId: festive.id, values: festiveValues });
  ok(festiveSend.status === 200, "a marketing template with an image, named fields and buttons is sent");
  const fc = JSON.stringify(wa.calls.filter((c) => c.body.template?.name === "festive_offer").pop()?.body.template?.components ?? []);
  ok(
    fc.includes('"link":"https://example.com/onam.jpg"') && fc.includes('"parameter_name":"first_name"') && fc.includes('"sub_type":"url","index":1') && fc.includes('"coupon_code":"FEST20"'),
    "…with the image link, named parameters, the link button ending and the coupon",
  );

  const newPhone = "7" + String(Date.now()).slice(-9);
  ok((await admin.fetch("/api/admin/whatsapp/conversations", { method: "POST", body: JSON.stringify({ phone: "123", templateId: followup.id, values: { "body:1": "R", "body:2": "1" } }) })).status === 400, "new chat: an invalid number is refused");
  ok((await kitchen.fetch("/api/admin/whatsapp/conversations", { method: "POST", body: JSON.stringify({ phone: newPhone, templateId: followup.id, values: {} }) })).status === 403, "new chat is admin-only → 403");
  const started = await admin.fetch("/api/admin/whatsapp/conversations", { method: "POST", body: JSON.stringify({ phone: newPhone, templateId: followup.id, values: { "body:1": "Ravi", "body:2": "#NEW001" } }) });
  const startedJ = await started.json();
  ok(started.status === 201 && startedJ.conversation?.phone === "91" + newPhone, "staff start a new WhatsApp chat with a template");
  const newDetail = await detail(startedJ.conversation.id);
  ok(newDetail.messages.length === 1 && newDetail.messages[0].body.includes("Ravi") && newDetail.replyWindow.open === false, "…the chat shows the template; normal replies wait until the customer answers");

  // Manual templates (for accounts without the business account id).
  const manualTpl = await admin.fetch("/api/admin/whatsapp/templates", { method: "POST", body: JSON.stringify({ name: "hand_added", language: "en", category: "UTILITY", body: "Hello {{1}}, thanks for ordering!" }) });
  const manualJ = await manualTpl.json();
  ok(manualTpl.status === 201 && manualJ.template.sendable === true && manualJ.template.variables.length === 1, "an approved template can be added by hand");
  ok((await admin.fetch("/api/admin/whatsapp/templates", { method: "POST", body: JSON.stringify({ name: "hand_added", language: "en", category: "UTILITY", body: "x" }) })).status === 409, "…once per name and language");
  ok((await admin.fetch("/api/admin/whatsapp/templates", { method: "POST", body: JSON.stringify({ name: "Bad Name!", language: "en", category: "UTILITY", body: "x" }) })).status === 400, "template names must match WhatsApp's format");
  ok((await admin.fetch(`/api/admin/whatsapp/templates/${followup.id}`, { method: "DELETE" })).status === 409, "synced templates are managed in WhatsApp Manager, not deleted here");
  ok((await admin.fetch(`/api/admin/whatsapp/templates/${manualJ.template.id}`, { method: "DELETE" })).status === 200, "a hand-added template can be removed");

  // Read receipts and staff "typing…".
  const readIn = `wamid.READ${Date.now()}`;
  await inbound(custPhone, "Thanks, I'll come and collect", { id: readIn });
  await waitFor(async () => ((await convByPhone(custPhone))?.unreadCount ? true : null));
  const waBeforeRead = wa.calls.length;
  await convAction(conv!.id, "read");
  ok(wa.calls.slice(waBeforeRead).some((c) => c.body.status === "read" && c.body.message_id === readIn && !c.body.typing_indicator), "opening an unread chat shows the customer blue ticks");
  const typingRes = await convAction(conv!.id, "typing");
  ok(typingRes.status === 200 && wa.calls.slice(waBeforeRead).some((c) => c.body.typing_indicator?.type === "text" && c.body.message_id === readIn), "while staff type a reply, the customer sees 'typing…'");

  // The assistant's "typing…": in the inbox and on the customer's phone.
  await convAction(conv!.id, "handback");
  ok((await convAction(conv!.id, "typing")).status === 409, "staff typing is only sent while a person handles the chat");
  const waBeforeAi = wa.calls.length;
  const aiBeforeTyping = (await aiMsgs(conv!.id)).length;
  const typingIn = `wamid.TYPING${Date.now()}`;
  await inbound(custPhone, "What time do you open tomorrow?", { id: typingIn });
  const typingSeen = await waitFor(async () => (((await listConvs()).conversations as ConvT[]).find((c) => c.id === conv!.id)?.typing ? true : null), 4000);
  ok(!!typingSeen, "staff see 'AI is typing…' while the assistant composes");
  ok(wa.calls.slice(waBeforeAi).some((c) => c.body.typing_indicator?.type === "text" && c.body.message_id === typingIn), "…and the customer sees WhatsApp's typing indicator on their message");
  await waitFor(async () => ((await aiMsgs(conv!.id)).length > aiBeforeTyping ? true : null));
  const stopped = await waitFor(async () => {
    const c = ((await listConvs()).conversations as ConvT[]).find((x) => x.id === conv!.id);
    return c && !c.typing ? c : null;
  });
  ok(!!stopped, "the typing indicator stops once the reply is sent");
  const idxTyping = wa.calls.findIndex((c, i) => i >= waBeforeAi && !!c.body.typing_indicator);
  const idxReply = wa.calls.findIndex((c, i) => i >= waBeforeAi && c.body.type === "text" && c.body.to === custPhone);
  ok(idxTyping >= 0 && idxReply > idxTyping, "…typing first, then the answer");


  // ---------- Payments: Cashfree, payment links, webhooks, refunds ----------
  section("Payments: Cashfree checkout, payment links, webhooks and refunds");
  const paySet = await (await admin.fetch("/api/admin/settings")).json();
  ok(paySet.payments?.cashfree?.configured === true && paySet.payments.cashfree.mode === "sandbox" && paySet.payments.razorpay.configured === true, "Settings shows both gateways and Cashfree's test mode");
  ok(!JSON.stringify(paySet).includes(CF_SECRET), "the Cashfree secret key is never sent to the browser");
  ok((await kitchen.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ paymentGateway: "CASHFREE" }) })).status === 403, "only admins choose the gateway → 403");
  ok((await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ paymentGateway: "PAYPAL" }) })).status === 400, "an unknown gateway is rejected");
  const toCf = await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ paymentGateway: "CASHFREE" }) });
  ok(toCf.status === 200 && (await toCf.json()).payments.active === "cashfree", "admin switches online payments to Cashfree");
  const pubPay = await waitFor(async () => {
    const j = await (await new Client().fetch("/api/settings")).json();
    return j.onlineGateway === "cashfree" ? j : null;
  });
  ok(pubPay?.onlineGatewayLabel === "Cashfree", "checkout names Cashfree as the payment partner");

  const stockOf = async (id: string) => ((await (await admin.fetch("/api/menu?all=1")).json()).items as { id: string; stock: number | null }[]).find((m) => m.id === id)?.stock ?? null;
  const cfDish = menu[1];
  const stockBeforeCf = await stockOf(cfDish.id);
  const placeOnline = async (qty = 1, method = "online") =>
    (await (
      await customer.fetch("/api/orders", {
        method: "POST",
        body: JSON.stringify({ items: [{ id: cfDish.id, qty }], name: "E2E Customer", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: method }),
      })
    ).json()) as { order: { id: string; total: number; status: string; paymentMethod: string; codBalanceDue: number }; gateway: string; paymentMethod: string; cashfree: { paymentSessionId: string; mode: string; orderId: string } };
  // Cashfree refusing to create a payment: short message for the customer, the real reason for the admin.
  cf.rejectNext = { status: 400, message: "order_meta.return_url : url is not valid", code: "order_meta.return_url_invalid" };
  const cfRefused = await customer.fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify({ items: [{ id: cfDish.id, qty: 1 }], name: "E2E Customer", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "online" }),
  });
  ok(cfRefused.status === 500 && (await cfRefused.json()).error === "Could not start payment. Try again.", "if Cashfree refuses to create a payment, the customer gets a short message");
  const refusedAudit = await (await admin.fetch("/api/admin/audit?action=payment.start_failed&limit=5")).json();
  ok(refusedAudit.total > 0 && JSON.stringify(refusedAudit).includes("order_meta.return_url : url is not valid"), "…and Cashfree's own reason is shown in Admin → Audit");
  const cfOne = await placeOnline(2);
  ok(cfOne.gateway === "cashfree" && !!cfOne.cashfree?.paymentSessionId && cfOne.cashfree.mode === "sandbox", "online checkout opens a Cashfree payment session");
  const cfo1 = cf.orders.get(cfOne.cashfree.orderId);
  ok(
    !!cfo1 && cfo1.order_amount === cfOne.order.total && cfo1.customer_details.customer_phone === phone && cfo1.order_meta.return_url.includes(`/pay/${cfOne.order.id}?k=`),
    "Cashfree is asked for exactly the order total, with a 10-digit phone and a return link",
  );
  ok(cf.versions.has("2026-01-01"), "requests use Cashfree API version 2026-01-01");
  ok(cfOne.order.status === "PENDING" && cfOne.order.paymentMethod === "cashfree", "the order waits for payment, recorded as a Cashfree order");
  const cfVerify = async (orderId: string) => (await (await customer.fetch("/api/payments/cashfree/verify", { method: "POST", body: JSON.stringify({ orderId }) })).json()) as { paid: boolean; alreadyVerified?: boolean; status?: string; order?: { paymentStatus: string; status: string; invoiceNo: string | null; codBalanceDue: number } };
  ok((await cfVerify(cfOne.order.id)).paid === false, "closing the payment window without paying does not mark the order paid");
  ok((await new Client().fetch("/api/payments/cashfree/verify", { method: "POST", body: JSON.stringify({ orderId: cfOne.order.id }) })).status === 401, "payment checks need the customer's login → 401");

  cfPay(cfOne.cashfree.orderId);
  const waBeforeCf = wa.calls.length;
  const paidOne = await cfVerify(cfOne.order.id);
  ok(paidOne.paid === true && paidOne.order?.paymentStatus === "PAID" && paidOne.order.status === "PLACED" && /^ELA-/.test(paidOne.order.invoiceNo || ""), "once Cashfree says PAID, the order is paid and confirmed with an invoice");
  const refOne = cfOne.order.id.slice(-6).toUpperCase();
  ok(!!(await waitFor(async () => wa.calls.slice(waBeforeCf).some((c) => c.body.to === "91" + phone && JSON.stringify(c.body).includes(refOne)))), "the customer gets the WhatsApp order confirmation");
  ok((await stockOf(cfDish.id)) === (stockBeforeCf === null ? null : stockBeforeCf - 2), "stock is reserved when the payment is confirmed");
  const againOne = await cfVerify(cfOne.order.id);
  await sleep(400);
  ok(againOne.paid === true && againOne.alreadyVerified === true && wa.calls.slice(waBeforeCf).filter((c) => JSON.stringify(c.body).includes(refOne)).length === 1, "a repeated check changes nothing and sends nothing twice");

  // Signed webhooks: Cashfree's server-to-server confirmation.
  const cfHook = (payload: unknown, opts: { sig?: string; ts?: string } = {}) => {
    const raw = JSON.stringify(payload);
    const ts = opts.ts ?? String(Math.floor(Date.now() / 1000));
    return new Client().fetch("/api/webhooks/cashfree", { method: "POST", body: raw, headers: { "x-webhook-timestamp": ts, "x-webhook-signature": opts.sig ?? cfSign(ts, raw) } });
  };
  const successEvent = (cfOrderId: string, ourId: string, amount: number, paymentId = 990000 + Math.floor(Math.random() * 9999)) => ({
    type: "PAYMENT_SUCCESS_WEBHOOK",
    event_time: new Date().toISOString(),
    data: {
      order: { order_id: cfOrderId, order_amount: amount, order_currency: "INR", order_tags: { ela_order: ourId } },
      payment: { cf_payment_id: paymentId, payment_status: "SUCCESS", payment_amount: amount, payment_currency: "INR" },
    },
  });
  const cfTwo = await placeOnline(1);
  ok((await cfHook(successEvent(cfTwo.cashfree.orderId, cfTwo.order.id, cfTwo.order.total), { sig: "forged" })).status === 401, "a forged Cashfree webhook is rejected → 401");
  const unsignedHook = await new Client().fetch("/api/webhooks/cashfree", { method: "POST", body: JSON.stringify(successEvent(cfTwo.cashfree.orderId, cfTwo.order.id, cfTwo.order.total)) });
  ok(unsignedHook.status === 401, "an unsigned Cashfree webhook is rejected → 401");
  const shortHook = await cfHook(successEvent(cfTwo.cashfree.orderId, cfTwo.order.id, cfTwo.order.total - 10));
  const orderNow = async (id: string) => ((await (await customer.fetch(`/api/orders/${id}`)).json()).order ?? {}) as { paymentStatus: string; status: string; refundStatus?: string | null };
  ok(shortHook.status === 200 && (await orderNow(cfTwo.order.id)).paymentStatus === "UNPAID", "a payment for less than the order total never marks it paid");
  const mismatch = await (await admin.fetch("/api/admin/audit?action=order.payment_mismatch&limit=5")).json();
  ok(mismatch.total > 0, "…and the mismatch is flagged in the audit log");
  await cfHook({ type: "PAYMENT_FAILED_WEBHOOK", data: { order: { order_id: cfTwo.cashfree.orderId, order_tags: { ela_order: cfTwo.order.id } }, payment: { cf_payment_id: 1, payment_status: "FAILED", payment_message: "Insufficient funds" } } });
  ok((await orderNow(cfTwo.order.id)).paymentStatus === "FAILED", "a failed attempt is recorded (the customer can still retry)");
  const waBeforeHook = wa.calls.length;
  const goodHook = await cfHook(successEvent(cfTwo.cashfree.orderId, cfTwo.order.id, cfTwo.order.total, 777001));
  ok(goodHook.status === 200 && (await orderNow(cfTwo.order.id)).paymentStatus === "PAID", "a signed success webhook confirms the payment on its own");
  await cfHook(successEvent(cfTwo.cashfree.orderId, cfTwo.order.id, cfTwo.order.total, 777001));
  await sleep(500);
  const refTwo = cfTwo.order.id.slice(-6).toUpperCase();
  ok(wa.calls.slice(waBeforeHook).filter((c) => JSON.stringify(c.body).includes(refTwo)).length === 1, "a redelivered webhook is applied once — one confirmation message");

  // The payment link (/pay/<order>?k=…) — what WhatsApp customers open.
  const cfThree = await placeOnline(1);
  const link = (await (await admin.fetch(`/api/admin/orders/${cfThree.order.id}/payment`)).json()) as { link: string; amountDue: number };
  ok(link.link?.includes(`/pay/${cfThree.order.id}?k=`) && link.amountDue === cfThree.order.total, "staff can copy an order's payment link");
  const key = new URL(link.link).searchParams.get("k")!;
  const badPage = await (await new Client().fetch(`/pay/${cfThree.order.id}?k=wrong`)).text();
  ok(badPage.includes("payment link isn") && !badPage.includes(refTwo), "a payment link with the wrong key shows nothing about the order");
  const payPage = await (await new Client().fetch(`/pay/${cfThree.order.id}?k=${key}`)).text();
  ok(payPage.includes(`#${cfThree.order.id.slice(-6).toUpperCase()}`) && payPage.includes(`data-pay-amount="${cfThree.order.total}"`), "the payment link shows the order summary and a Pay button");
  ok((await new Client().fetch(`/api/pay/${cfThree.order.id}`, { method: "POST", body: JSON.stringify({ k: "wrong" }) })).status === 403, "starting a payment needs the link's key → 403");
  const startPay = await (await new Client().fetch(`/api/pay/${cfThree.order.id}`, { method: "POST", body: JSON.stringify({ k: key }) })).json();
  ok(startPay.gateway === "cashfree" && startPay.cashfree.paymentSessionId === cfThree.cashfree.paymentSessionId && startPay.amount === cfThree.order.total, "the link reuses the open Cashfree payment for the same amount (no double charge)");
  cfPay(cfThree.cashfree.orderId);
  const paidPage = await (await new Client().fetch(`/pay/${cfThree.order.id}?k=${key}`)).text();
  ok(paidPage.includes("Payment received") && (await orderNow(cfThree.order.id)).paymentStatus === "PAID", "returning from Cashfree, the page checks Cashfree itself and confirms the order");
  const afterPaid = await new Client().fetch(`/api/pay/${cfThree.order.id}`, { method: "POST", body: JSON.stringify({ k: key }) });
  ok(afterPaid.status === 409 && (await afterPaid.json()).paid === true, "a paid order can't be paid again from its link");

  // An expired attempt gets a fresh Cashfree order; the old one can't be reused.
  const cfFour = await placeOnline(1);
  cf.orders.get(cfFour.cashfree.orderId)!.order_status = "EXPIRED";
  const k4 = new URL(((await (await admin.fetch(`/api/admin/orders/${cfFour.order.id}/payment`)).json()) as { link: string }).link).searchParams.get("k")!;
  const retry = await (await new Client().fetch(`/api/pay/${cfFour.order.id}`, { method: "POST", body: JSON.stringify({ k: k4 }) })).json();
  ok(retry.cashfree?.orderId === `${cfFour.order.id}-2`, "a retry after the first attempt expired opens attempt -2");
  cfPay(retry.cashfree.orderId);
  const confirmed = await (await new Client().fetch(`/api/pay/${cfFour.order.id}/confirm`, { method: "POST", body: JSON.stringify({ k: k4 }) })).json();
  ok(confirmed.paid === true && (await orderNow(cfFour.order.id)).paymentStatus === "PAID", "…and paying it confirms the order");
  const checkPaid = await (await admin.fetch(`/api/admin/orders/${cfFour.order.id}/payment`, { method: "POST" })).json();
  ok(checkPaid.paid === true, "staff 'Check payment' agrees with the gateway");

  // COD confirmation amount through Cashfree.
  await admin.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ codEnabled: true, codConfirmAmount: 40 }) });
  const codCf = await placeOnline(1, "cod");
  ok(codCf.paymentMethod === "cod_confirm" && cf.orders.get(codCf.cashfree.orderId)?.order_amount === 40, "COD confirmation charges exactly ₹40 through Cashfree");
  cfPay(codCf.cashfree.orderId);
  const codPaid = await cfVerify(codCf.order.id);
  ok(codPaid.paid === true && codPaid.order?.paymentStatus === "PARTIAL" && codPaid.order.codBalanceDue === codCf.order.total - 40, "…then the order is confirmed with the rest due in cash (PARTIAL)");
  await admin.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ codConfirmAmount: 0 }) });

  // Refunds (spec #12).
  ok((await kitchen.fetch(`/api/admin/orders/${cfOne.order.id}/refund`, { method: "POST", body: JSON.stringify({}) })).status === 403, "only admins can refund → 403");
  ok((await admin.fetch(`/api/admin/orders/${cfFour.order.id}-x/refund`, { method: "POST", body: JSON.stringify({}) })).status === 404, "refunding an unknown order → 404");
  const ref1 = await admin.fetch(`/api/admin/orders/${cfOne.order.id}/refund`, { method: "POST", body: JSON.stringify({ cancel: true, note: "Customer cancelled" }) });
  const ref1j = await ref1.json();
  ok(ref1.status === 200 && ref1j.order.paymentStatus === "REFUNDED" && ref1j.order.status === "CANCELLED", "admin cancels and refunds a paid order through Cashfree");
  ok(cf.refunds.some((r) => r.orderId === cfOne.cashfree.orderId && r.refund_amount === cfOne.order.total && r.refund_id === `rf-${cfOne.order.id}`), "Cashfree is asked to refund exactly what was paid, once per order");
  ok((await admin.fetch(`/api/admin/orders/${cfOne.order.id}/refund`, { method: "POST", body: JSON.stringify({}) })).status === 409, "the same order can't be refunded twice → 409");
  ok((await admin.fetch(`/api/admin/orders/${cfFour.order.id}-0/refund`, { method: "POST", body: JSON.stringify({}) })).status === 404, "…and unknown orders are refused");
  cf.refundMode = "PENDING";
  const ref2 = await (await admin.fetch(`/api/admin/orders/${cfTwo.order.id}/refund`, { method: "POST", body: JSON.stringify({}) })).json();
  ok(ref2.order?.refundStatus === "PENDING" && ref2.order.paymentStatus === "PAID", "a refund Cashfree is still processing shows as in progress");
  await cfHook({ type: "REFUND_STATUS_WEBHOOK", data: { refund: { refund_id: `rf-${cfTwo.order.id}`, order_id: cfTwo.cashfree.orderId, refund_status: "SUCCESS" } } });
  ok((await orderNow(cfTwo.order.id)).paymentStatus === "REFUNDED", "…and Cashfree's refund webhook completes it");
  cf.refundMode = "SUCCESS";
  const manualRef = await (await admin.fetch(`/api/admin/orders/${codCf.order.id}/refund`, { method: "POST", body: JSON.stringify({ manual: true, note: "Paid back in cash" }) })).json();
  ok(manualRef.order?.paymentStatus === "REFUNDED" && manualRef.order.refundStatus === "MANUAL", "a refund made outside the system can be recorded");
  const refundAudit = await (await admin.fetch("/api/admin/audit?action=order.refunded&limit=5")).json();
  ok(refundAudit.total >= 2, "refunds are in the audit log");

  // Back to Razorpay for the rest of the run.
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ paymentGateway: "RAZORPAY" }) });

  section("Payment safety: retries, late payments and payments still going through");
  // Razorpay: tapping Pay again reuses the same Razorpay order, so a late
  // payment on it is never lost — the pay page reads it back from Razorpay.
  const rzWeb = await (
    await customer.fetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({ items: [{ id: menu[1].id, qty: 1 }], name: "E2E Customer", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "online" }),
    })
  ).json();
  ok(rzWeb.gateway === "razorpay" && !!rzWeb.razorpay?.orderId, "with Razorpay chosen, checkout opens a Razorpay order");
  const rzKey = new URL(((await (await admin.fetch(`/api/admin/orders/${rzWeb.order.id}/payment`)).json()) as { link: string }).link).searchParams.get("k")!;
  const rzStart1 = await (await new Client().fetch(`/api/pay/${rzWeb.order.id}`, { method: "POST", body: JSON.stringify({ k: rzKey }) })).json();
  const rzStart2 = await (await new Client().fetch(`/api/pay/${rzWeb.order.id}`, { method: "POST", body: JSON.stringify({ k: rzKey }) })).json();
  ok(rzStart1.razorpay?.orderId === rzWeb.razorpay.orderId && rzStart2.razorpay?.orderId === rzWeb.razorpay.orderId, "tapping Pay again reuses the same Razorpay order — never a second one to pay");
  rzpPay(rzWeb.razorpay.orderId);
  const rzPage = await (await new Client().fetch(`/pay/${rzWeb.order.id}?k=${rzKey}`)).text();
  const rzNow = (await (await customer.fetch(`/api/orders/${rzWeb.order.id}`)).json()).order as { paymentStatus: string; status: string };
  ok(rzPage.includes("Payment received") && rzNow.paymentStatus === "PAID" && rzNow.status === "PLACED", "a payment made later on that order is read back from Razorpay and confirms it");
  // Razorpay's own webhook confirms a payment even if the customer closed the page.
  const rzLate = await (
    await customer.fetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({ items: [{ id: menu[1].id, qty: 1 }], name: "E2E Customer", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "online" }),
    })
  ).json();
  const rzLatePay = rzpPay(rzLate.razorpay.orderId);
  const rzEvent = JSON.stringify({
    entity: "event",
    event: "order.paid",
    payload: {
      payment: { entity: { id: rzLatePay.id, amount: rzLatePay.amount, status: "captured", order_id: rzLate.razorpay.orderId } },
      order: { entity: { id: rzLate.razorpay.orderId, amount: rzLatePay.amount, status: "paid", notes: { orderId: rzLate.order.id } } },
    },
  });
  const rzForged = await new Client().fetch("/api/webhooks/razorpay", { method: "POST", body: rzEvent, headers: { "x-razorpay-signature": "0".repeat(64) } });
  ok(rzForged.status === 400, "a forged Razorpay payment webhook is rejected");
  const rzHook = await new Client().fetch("/api/webhooks/razorpay", {
    method: "POST",
    body: rzEvent,
    headers: { "x-razorpay-signature": crypto.createHmac("sha256", RZP_WEBHOOK_SECRET).update(rzEvent).digest("hex") },
  });
  const rzLateNow = (await (await customer.fetch(`/api/orders/${rzLate.order.id}`)).json()).order as { paymentStatus: string };
  ok(rzHook.status === 200 && rzLateNow.paymentStatus === "PAID", "Razorpay's signed order.paid webhook confirms the order on its own");

  // Cashfree: a payment still going through is reported as such, never as "not placed".
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ paymentGateway: "CASHFREE" }) });
  const cfPend = await placeOnline(1);
  cfPay(cfPend.cashfree.orderId, "PENDING");
  const cfPendV = await cfVerify(cfPend.order.id);
  ok(cfPendV.paid === false && cfPendV.status === "PENDING" && (cfPendV as { pending?: boolean }).pending === true, "a Cashfree payment still going through is reported as pending, not 'not placed'");
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ paymentGateway: "RAZORPAY" }) });

  // ---------- Memberships on Cashfree AutoPay ----------
  section("Memberships on Cashfree AutoPay: sign-up, renewals, cancellation");
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ paymentGateway: "CASHFREE" }) });
  const cfPlanRes = await admin.fetch("/api/plans", { method: "POST", body: JSON.stringify({ name: "E2E AutoPay", price: 299, interval: "MONTHLY", discountPercent: 15, freeDelivery: true }) });
  const cfPlanJson = (await cfPlanRes.json()) as { plan: { id: string }; warning: string | null };
  ok(cfPlanRes.status === 201 && !cfPlanJson.warning, "a new plan needs no Razorpay set-up while Cashfree bills memberships");
  ok((await (await admin.fetch("/api/plans?all=1")).json()).billing === "cashfree", "the Memberships screen says memberships are billed on Cashfree");

  const mPhone = "7" + String(Date.now()).slice(-9);
  await new Client().fetch("/api/auth/otp/request", { method: "POST", body: JSON.stringify({ phone: mPhone, mode: "signup" }) });
  const member = new Client();
  await member.fetch("/api/auth/otp/verify", { method: "POST", body: JSON.stringify({ phone: mPhone, code: await readOtp("91" + mPhone), name: "Asha Member" }) });
  type MemberSub = { id: string; status: string; currentEnd: string | null; charges: unknown[]; cashfreeSubscriptionId: string | null };
  const memberSub = async (id: string) => ((await (await member.fetch("/api/subscriptions")).json()).subscriptions as MemberSub[]).find((x) => x.id === id)!;
  const benefits = async () => (await (await member.fetch("/api/auth/me")).json()).membership as { active: boolean; discountPercent: number; freeDelivery: boolean; renewsAt: string | null };

  const join = await member.fetch("/api/subscriptions", { method: "POST", body: JSON.stringify({ planId: cfPlanJson.plan.id }) });
  const joinJson = (await join.json()) as { gateway: string; cashfree: { sessionId: string; mode: string }; subscription: MemberSub };
  ok(join.status === 200 && joinJson.gateway === "cashfree" && !!joinJson.cashfree?.sessionId && joinJson.cashfree.mode === "sandbox", "signing up opens Cashfree's AutoPay approval");
  const cfSubId = joinJson.subscription.cashfreeSubscriptionId!;
  const cfs = cf.subs.get(cfSubId)!;
  const cfp = cf.plans.get(cfs.plan_details.plan_id)!;
  ok(cfp.plan_type === "PERIODIC" && cfp.plan_recurring_amount === 299 && cfp.plan_interval_type === "MONTH" && cfp.plan_intervals === 1, "Cashfree gets a monthly ₹299 plan that it debits by itself");
  ok(cfs.authorization_details.authorization_amount === 299 && cfs.authorization_details.authorization_amount_refund === false, "approving AutoPay pays the first month (₹299, kept)");
  const firstDebitIn = new Date(cfs.subscription_first_charge_time!).getTime() - Date.now();
  ok(firstDebitIn > 27 * 86_400_000 && firstDebitIn < 32 * 86_400_000, "Cashfree's own debits start a month later");
  ok(cfs.customer_details.customer_phone === mPhone && JSON.stringify(cfs.subscription_meta?.notification_channel) === '["SMS"]', "Cashfree gets the customer's number and notifies by SMS");
  const cfReturn = new URL(cfs.subscription_meta!.return_url!);
  ok(cfReturn.pathname === "/api/subscriptions/cashfree/return" && cfReturn.searchParams.get("s") === joinJson.subscription.id, "Cashfree brings the customer back to the site");

  const early = await new Client().fetch(cfReturn.pathname + cfReturn.search);
  ok(early.status === 303 && (early.headers.get("location") || "").includes("autopay=pending") && (await benefits()).active === false, "back before approving: 'confirming', and no benefits yet");

  cfSubApprove(cfSubId);
  const backApproved = await new Client().fetch(cfReturn.pathname + cfReturn.search, { method: "POST" });
  ok(backApproved.status === 303 && (backApproved.headers.get("location") || "").includes("autopay=active"), "after approving, the customer lands on 'membership active'");
  const b1 = await benefits();
  ok(b1.active && b1.discountPercent === 15 && b1.freeDelivery, "member benefits apply straight away");
  const renews1 = new Date(b1.renewsAt!).getTime();
  ok(renews1 - Date.now() > 27 * 86_400_000 && renews1 - Date.now() < 32 * 86_400_000, "…paid up for one month");
  const welcomes = () => wa.calls.filter((c) => c.body.to === "91" + mPhone && JSON.stringify(c.body).includes("Welcome to")).length;
  ok(!!(await waitFor(async () => welcomes() === 1)), "a WhatsApp welcome is sent");
  await new Client().fetch(cfReturn.pathname + cfReturn.search);
  const row1 = await memberSub(joinJson.subscription.id);
  ok(row1.status === "ACTIVE" && row1.charges.length === 1 && new Date(row1.currentEnd!).getTime() === renews1 && welcomes() === 1, "the same news twice changes nothing (one payment, one welcome)");

  const renewal = cfSubCharge(cfSubId);
  const subEvent = (type: string, data: Record<string, unknown>) => ({ type, event_time: new Date().toISOString(), data: { subscription_id: cfSubId, cf_subscription_id: cfs.cf_subscription_id, ...data } });
  const paidEvent = subEvent("SUBSCRIPTION_PAYMENT_SUCCESS", { payment_id: renewal.payment_id, cf_payment_id: renewal.cf_payment_id, payment_type: "CHARGE", payment_status: "SUCCESS", payment_amount: 299 });
  const renewHook = await cfHook(paidEvent);
  const row2 = await memberSub(joinJson.subscription.id);
  ok(renewHook.status === 200 && row2.charges.length === 2 && new Date(row2.currentEnd!).getTime() > renews1 + 27 * 86_400_000, "Cashfree's monthly debit (signed webhook) adds a month");
  await cfHook(paidEvent);
  ok((await memberSub(joinJson.subscription.id)).charges.length === 2, "a replayed renewal webhook adds nothing");
  const forgedRenewal = await cfHook(subEvent("SUBSCRIPTION_PAYMENT_SUCCESS", { payment_id: "made-up", cf_payment_id: 1, payment_type: "CHARGE", payment_status: "SUCCESS", payment_amount: 299 }), { sig: "bogus" });
  ok(forgedRenewal.status === 401 && (await memberSub(joinJson.subscription.id)).charges.length === 2, "a forged renewal is refused and adds nothing (memberships are only read from Cashfree)");

  cfSubCharge(cfSubId);
  const dailyRun = await admin.fetch("/api/cron/meal-plans", { method: "POST" });
  ok(dailyRun.status === 200 && (await memberSub(joinJson.subscription.id)).charges.length === 3, "the daily run catches a renewal whose webhook never came");
  const memberAccounts = (await (await admin.fetch("/api/admin/accounts")).json()).invoices as { paymentType: string; paymentMethod: string; customerPhone: string }[];
  ok(memberAccounts.filter((i) => i.paymentType === "Subscription" && i.paymentMethod === "cashfree" && i.customerPhone === "91" + mPhone).length === 3, "each membership payment shows in Accounts, as paid via Cashfree");

  cfs.subscription_status = "CUSTOMER_CANCELLED";
  await cfHook(subEvent("SUBSCRIPTION_STATUS_CHANGED", { subscription_details: { subscription_id: cfSubId, subscription_status: "CUSTOMER_CANCELLED" } }));
  ok((await memberSub(joinJson.subscription.id)).status === "CANCELLED" && !(await benefits()).active, "cancelling AutoPay in the UPI app ends the membership");

  const plansBefore = cf.plans.size;
  const join2 = (await (await member.fetch("/api/subscriptions", { method: "POST", body: JSON.stringify({ planId: cfPlanJson.plan.id }) })).json()) as { subscription: MemberSub };
  ok(cf.plans.size === plansBefore, "re-joining reuses the same Cashfree plan");
  cfSubApprove(join2.subscription.cashfreeSubscriptionId!);
  ok((await memberSub(join2.subscription.id)).status === "ACTIVE" && (await benefits()).active, "opening the membership page after approving shows it active, even without a webhook");
  const cancel2 = await member.fetch(`/api/subscriptions/${join2.subscription.id}/cancel`, { method: "POST" });
  ok(cancel2.status === 200 && !(await cancel2.json()).warning && !!cf.subs.get(join2.subscription.cashfreeSubscriptionId!)?.manage.includes("CANCEL"), "cancelling on the site stops the AutoPay at Cashfree");
  ok(!(await benefits()).active, "…and the benefits");

  await admin.fetch(`/api/plans/${cfPlanJson.plan.id}`, { method: "PATCH", body: JSON.stringify({ price: 349 }) });
  const join3 = (await (await member.fetch("/api/subscriptions", { method: "POST", body: JSON.stringify({ planId: cfPlanJson.plan.id }) })).json()) as { subscription: MemberSub };
  const plan3 = cf.plans.get(cf.subs.get(join3.subscription.cashfreeSubscriptionId!)!.plan_details.plan_id)!;
  ok(plan3.plan_recurring_amount === 349 && plan3.plan_id !== cfp.plan_id && cfp.plan_recurring_amount === 299, "after a price change, new members get a new ₹349 Cashfree plan; existing mandates are untouched");

  cf.rejectNext = { status: 400, message: "authorization_details.payment_methods : upi is not enabled", code: "payment_methods_invalid" };
  const refusedJoin = await member.fetch("/api/subscriptions", { method: "POST", body: JSON.stringify({ planId: cfPlanJson.plan.id }) });
  const refusedAuditRows = await (await admin.fetch("/api/admin/audit?action=payment.start_failed&limit=5")).json();
  ok(refusedJoin.status === 502 && JSON.stringify(refusedAuditRows).includes("upi is not enabled"), "if Cashfree refuses, the customer gets a short message and Cashfree's reason is in Admin → Audit");
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ paymentGateway: "RAZORPAY" }) });

  // ---------- WhatsApp ordering, end to end (#8–#14) ----------
  section("WhatsApp ordering: suggest → cart → checkout → payment link → paid");
  await admin.fetch("/api/admin/ai", { method: "PATCH", body: JSON.stringify({ provider: "OPENAI" }) });
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ paymentGateway: "CASHFREE" }) });
  const ordSet = (await (await admin.fetch("/api/admin/settings")).json()).ordering;
  ok(ordSet?.enabled === true && ordSet.checks.ai === true && ordSet.checks.payments === "Cashfree" && ordSet.checks.locations > 0, "WhatsApp ordering is on, with its readiness checklist");

  type Row = { id: string; title: string; description?: string };
  const buyer = "919" + String(Date.now()).slice(-9);
  const buyerName = "Meera Nair";
  const say = (text: string, id?: string) => inbound(buyer, text, { name: buyerName, id });
  const tap = (replyId: string, title: string, kind: "button" | "list" = "button") => {
    const raw = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "WABA",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: { display_phone_number: "917907577979", phone_number_id: "100200300" },
                contacts: [{ profile: { name: buyerName }, wa_id: buyer }],
                messages: [
                  {
                    from: buyer,
                    id: `wamid.TAP${Date.now()}${inboundSeq++}`,
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: "interactive",
                    interactive: kind === "button" ? { type: "button_reply", button_reply: { id: replyId, title } } : { type: "list_reply", list_reply: { id: replyId, title } },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    return postHook(raw, waSign(raw));
  };
  const outTo = (from: number) => wa.calls.slice(from).filter((c) => c.body.to === buyer && (c.body.type === "interactive" || c.body.type === "text"));
  const next = (from: number, pred: (c: WaCall) => boolean = () => true) => waitFor(async () => outTo(from).find(pred) ?? null, 9000);
  const isInteractive = (c: WaCall) => c.body.type === "interactive";
  const rowsOf = (c: WaCall | null) => ((c?.body.interactive?.action as { sections?: { rows: Row[] }[] } | undefined)?.sections ?? []).flatMap((x) => x.rows);
  const buttonsOf = (c: WaCall | null) => ((c?.body.interactive?.action as { buttons?: { reply: { id: string; title: string } }[] } | undefined)?.buttons ?? []).map((b) => b.reply);
  const bodyOf = (c: WaCall | null) => c?.body.interactive?.body?.text ?? c?.body.text?.body ?? "";
  const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  type AdminOrder = { id: string; source: string; total: number; status: string; paymentStatus: string; paymentMethod: string; invoiceNo: string | null; address: string; customerPhone: string; deliveryFee: number; items: { name: string; qty: number; price: number }[] };
  const ordersFor = async () => ((await (await admin.fetch("/api/orders")).json()).orders as AdminOrder[]).filter((o) => o.customerPhone === `+${buyer}`);
  const orderById = async (id: string) => (await (await admin.fetch(`/api/orders/${id}`)).json()).order as AdminOrder;
  const live = (await (await new Client().fetch("/api/menu")).json()).items as { id: string; name: string; price: number; discountPercent: number; stock: number | null }[];
  const dish = live.find((m) => /fish/i.test(m.name)) ?? live[0];
  const veg = live.find((m) => /veg/i.test(m.name))!;
  const dishEff = eff(dish);

  // The AI understands the request and suggests real dishes to tap.
  let mark = wa.calls.length;
  ai.calls.length = 0;
  await say("Hi! I want to order dinner for one");
  const sugg = await next(mark, isInteractive);
  const suggRows = rowsOf(sugg);
  ok(sugg?.body.interactive?.type === "list" && bodyOf(sugg).startsWith("For dinner for one") && suggRows.length === 2, "'dinner for one' → the AI suggests dishes as a list to tap");
  ok(suggRows.every((r) => live.some((m) => r.id === `o:d:${m.id}`)) && suggRows.every((r) => r.title.length <= 24 && (r.description ?? "").length <= 72), "…only real dishes from the live menu, within WhatsApp's list limits");
  const orderSys = ai.calls[ai.calls.length - 1]?.body.messages?.[0]?.content ?? "";
  ok(orderSys.includes("Taking orders here on WhatsApp") && orderSys.includes(`[${live[0].id}]`) && orderSys.includes("Cart: empty."), "the AI gets the live menu with ids, the ordering rules and the customer's cart");
  ok(wa.calls.slice(mark).some((c) => !!c.body.typing_indicator), "…and the customer sees 'typing…' while it thinks");

  // Tap a dish → how many → cart.
  mark = wa.calls.length;
  await tap(`o:d:${dish.id}`, dish.name, "list");
  const dishMsg = await next(mark, isInteractive);
  ok(buttonsOf(dishMsg).map((b) => b.id).join() === `o:q:${dish.id}:1,o:q:${dish.id}:2,o:q:${dish.id}:3` && bodyOf(dishMsg).includes(rupees(dishEff)), "tapping a dish asks how many, with its real price");
  mark = wa.calls.length;
  await tap(`o:q:${dish.id}:2`, "2");
  const cart1 = await next(mark, isInteractive);
  ok(bodyOf(cart1).includes(`2× ${dish.name} — ${rupees(dishEff * 2)}`) && buttonsOf(cart1).map((b) => b.title).join() === "Checkout,Add more,Edit order", "the cart shows 2 × the dish at the live price, with Checkout / Add more / Edit order");
  mark = wa.calls.length;
  await tap(`o:d:${dish.id}`, dish.name, "list");
  await next(mark, isInteractive);
  mark = wa.calls.length;
  await say("3");
  ok(bodyOf(await next(mark, isInteractive)).includes(`3× ${dish.name}`), "typing a number sets the quantity");

  // The AI adds what it understood; "menu" shows the live menu.
  mark = wa.calls.length;
  await say("Please also add one veg meal");
  const cart3 = await next(mark, isInteractive);
  ok(bodyOf(cart3).startsWith(`Added a ${veg.name}`) && bodyOf(cart3).includes(`1× ${veg.name}`) && bodyOf(cart3).includes(`3× ${dish.name}`), "the AI adds the dish it understood; its words lead the cart message");
  mark = wa.calls.length;
  await say("menu");
  const menuMsg = await next(mark, isInteractive);
  ok(menuMsg?.body.interactive?.type === "list" && rowsOf(menuMsg).length === live.filter((m) => m.stock === null || m.stock > 0).length, "typing 'menu' shows the whole live menu as a list");
  ok(bodyOf(menuMsg).includes(`Most Popular: *${fish.name}*`), "…headed by the dish featured on the website");

  // An invented price never reaches the customer.
  mark = wa.calls.length;
  await say("is there any special price today?");
  const guarded = await next(mark);
  await sleep(300);
  ok(!JSON.stringify(wa.calls.slice(mark)).includes("₹99"), "an invented price from the AI is never sent");
  ok(guarded?.body.interactive?.type === "list", "…the live menu with real prices is sent instead");
  ok(((await (await admin.fetch("/api/admin/audit?action=ai.price_blocked&limit=1")).json()).total ?? 0) > 0, "…and the blocked reply is in the audit log");

  // Sold out: not offered, and removed at checkout.
  await admin.fetch(`/api/menu/${veg.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) });
  mark = wa.calls.length;
  await tap(`o:d:${veg.id}`, veg.name, "list");
  const soldMsg = await next(mark, isInteractive);
  ok(bodyOf(soldMsg).includes("sold out") && !rowsOf(soldMsg).some((r) => r.id === `o:d:${veg.id}`), "a sold-out dish can't be picked and isn't offered");
  mark = wa.calls.length;
  await tap("o:x", "Checkout");
  const dropped = await next(mark, isInteractive);
  ok(bodyOf(dropped).includes(`${veg.name} is sold out`) && !bodyOf(dropped).includes(`× ${veg.name}`), "checkout re-checks stock: the sold-out dish is taken out and the customer is told");
  await admin.fetch(`/api/menu/${veg.id}`, { method: "PATCH", body: JSON.stringify({ stock: veg.stock }) });

  // Checkout: area → time → summary (the delivery point is the address, as on the website).
  mark = wa.calls.length;
  await tap("o:x", "Checkout");
  const areaMsg = await next(mark, isInteractive);
  const areaRows = rowsOf(areaMsg);
  ok(areaRows.length > 1 && areaRows.every((r) => r.id.startsWith("o:a:") && /delivery/i.test(r.description ?? "")), "checkout asks for the delivery area, each with its fee");
  const area = areaRows.find((r) => r.id === `o:a:${locationId}`) ?? areaRows[0];
  const areaLoc = ((await (await new Client().fetch("/api/locations")).json()).locations as { id: string; name: string; area: string | null; deliveryFee: number }[]).find((l) => `o:a:${l.id}` === area.id)!;
  const place = areaLoc.area ? `${areaLoc.name}, ${areaLoc.area}` : areaLoc.name;
  mark = wa.calls.length;
  await tap(area.id, area.title, "list");
  const slotMsg = await next(mark, isInteractive);
  const slotRows = rowsOf(slotMsg);
  ok(slotRows.length > 0 && slotRows.every((r) => r.id.startsWith("o:s:")), "then a delivery time from the real schedule");
  mark = wa.calls.length;
  await tap(slotRows[0].id, slotRows[0].title, "list");
  const reviewMsg = await next(mark, isInteractive);
  const total1 = dishEff * 3 + areaLoc.deliveryFee;
  ok(!outTo(mark).some((c) => /address/i.test(bodyOf(c))), "no address question — the delivery point is the address, as on the website");
  ok(bodyOf(reviewMsg).includes(`*Total: ${rupees(total1)}*`) && bodyOf(reviewMsg).includes(`📍 ${place}`) && bodyOf(reviewMsg).includes(buyerName), "the summary shows the items, delivery fee, exact total, delivery point and name");
  ok(buttonsOf(reviewMsg)[0]?.title === `Pay ${rupees(total1)}` && buttonsOf(reviewMsg).some((b) => b.id === "o:p:cod"), "…with Pay online and Cash on delivery buttons");

  // A price change before confirming: new total shown, nothing ordered.
  await admin.fetch(`/api/menu/${dish.id}`, { method: "PATCH", body: JSON.stringify({ price: dish.price + 10 }) });
  const newEff = eff({ ...dish, price: dish.price + 10 });
  const total2 = newEff * 3 + areaLoc.deliveryFee;
  mark = wa.calls.length;
  await tap("o:p:online", "Pay");
  const requote = await next(mark, isInteractive);
  ok(outTo(mark).some((c) => /price changed/i.test(bodyOf(c))) && bodyOf(requote).includes(`*Total: ${rupees(total2)}*`), "if a price changes before confirming, the customer sees the new total first");
  ok((await ordersFor()).length === 0, "…and nothing was ordered at the old price");

  // Confirm → order + payment link.
  mark = wa.calls.length;
  await tap("o:p:online", "Pay");
  const linkMsg = await next(mark, (c) => c.body.interactive?.type === "cta_url");
  const linkParams = (linkMsg?.body.interactive?.action as { parameters?: { display_text: string; url: string } } | undefined)?.parameters;
  ok(linkParams?.display_text === `Pay ${rupees(total2)}` && /\/pay\/[a-z0-9]+\?k=/.test(linkParams.url), "confirming creates the order and sends a secure payment link button");
  const waOrder = (await ordersFor())[0];
  ok(waOrder?.source === "whatsapp" && waOrder.total === total2 && waOrder.status === "PENDING" && waOrder.paymentStatus === "UNPAID", "the order is in the Admin Panel as a WhatsApp order awaiting payment, at the confirmed total");
  ok(!!waOrder && waOrder.items.some((i) => i.name === dish.name && i.qty === 3 && i.price === newEff) && waOrder.address === place && waOrder.deliveryFee === areaLoc.deliveryFee, "…with dishes, quantities, prices, delivery charge and the delivery point as the address (same as a website order)");
  ok(!!(await convByPhone(buyer))?.customerId, "the WhatsApp number becomes a CRM customer linked to the chat");
  mark = wa.calls.length;
  await tap("o:p:online", "Pay");
  await next(mark, (c) => c.body.interactive?.type === "cta_url");
  ok((await ordersFor()).length === 1, "tapping Pay again resends the same link — never a second order");
  const linkKey = new URL(linkParams!.url).searchParams.get("k")!;
  const opened = await (await new Client().fetch(`/api/pay/${waOrder.id}`, { method: "POST", body: JSON.stringify({ k: linkKey }) })).json();
  ok(opened.gateway === "cashfree" && opened.amount === total2 && cf.orders.get(opened.cashfree.orderId)?.order_amount === total2, "opening the link asks Cashfree for exactly the confirmed total");
  ok((await orderById(waOrder.id)).paymentStatus === "UNPAID", "…opening or clicking the link marks nothing paid");
  mark = wa.calls.length;
  cfPay(opened.cashfree.orderId);
  await cfHook(successEvent(opened.cashfree.orderId, waOrder.id, total2, 777888));
  const paidWa = await orderById(waOrder.id);
  ok(paidWa.paymentStatus === "PAID" && paidWa.status === "PLACED" && !!paidWa.invoiceNo, "Cashfree's verified webhook marks it Paid and Confirmed");
  ok(!!(await waitFor(async () => wa.calls.slice(mark).some((c) => c.body.to === buyer && JSON.stringify(c.body).includes("confirmed")))), "the customer gets the WhatsApp order confirmation");
  mark = wa.calls.length;
  await say("cart");
  ok(bodyOf(await next(mark, isInteractive)).includes("Your order is empty"), "after payment the WhatsApp cart starts afresh");
  await admin.fetch(`/api/menu/${dish.id}`, { method: "PATCH", body: JSON.stringify({ price: dish.price }) });

  // Second order, cash on delivery: the area is remembered.
  mark = wa.calls.length;
  await tap(`o:q:${dish.id}:1`, "1");
  await next(mark, isInteractive);
  mark = wa.calls.length;
  await tap("o:x", "Checkout");
  const slot2 = await next(mark, isInteractive);
  ok(rowsOf(slot2).length > 0 && rowsOf(slot2).every((r) => r.id.startsWith("o:s:")), "the next order remembers the area and only asks for a time");
  mark = wa.calls.length;
  await tap(rowsOf(slot2)[0].id, rowsOf(slot2)[0].title, "list");
  const review2 = await next(mark, isInteractive);
  ok(/Total:/.test(bodyOf(review2)) && !outTo(mark).some((c) => /address/i.test(bodyOf(c))), "…then straight to the summary — the address is never asked again");
  mark = wa.calls.length;
  await tap("o:as", "Use this address");
  ok(/Total:/.test(bodyOf(await next(mark, isInteractive))), "an old 'Use this address' button from an earlier chat still just shows the summary");
  mark = wa.calls.length;
  await tap("o:p:cod", "Cash on delivery");
  const codWa = await waitFor(async () => (await ordersFor()).find((o) => o.paymentMethod === "cod") ?? null);
  ok(codWa?.status === "PLACED" && !!codWa.invoiceNo && codWa.total === dishEff + areaLoc.deliveryFee, "Cash on delivery places the order straight away");
  ok(!!(await waitFor(async () => wa.calls.slice(mark).some((c) => c.body.to === buyer && JSON.stringify(c.body).includes("confirmed")))), "…and confirms it on WhatsApp");

  // Two taps at the same moment: steps run one after the other, nothing is lost.
  mark = wa.calls.length;
  await Promise.all([tap(`o:q:${dish.id}:1`, "1"), tap(`o:q:${dish.id}:1`, "1")]);
  const both = await waitFor(async () => (outTo(mark).filter(isInteractive).length >= 2 ? outTo(mark).filter(isInteractive) : null));
  ok(!!both && bodyOf(both[both.length - 1]).includes(`2× ${dish.name}`), "two simultaneous taps both count (2 in the cart, not 1)");

  // A changed cart replaces an earlier unpaid order instead of re-sending its old link.
  mark = wa.calls.length;
  await tap("o:x", "Checkout");
  const slotR = await next(mark, isInteractive);
  mark = wa.calls.length;
  await tap(rowsOf(slotR)[0].id, rowsOf(slotR)[0].title, "list");
  await next(mark, isInteractive);
  mark = wa.calls.length;
  await tap("o:p:online", "Pay");
  await next(mark, (c) => c.body.interactive?.type === "cta_url");
  const firstUnpaid = (await ordersFor()).find((o) => o.status === "PENDING")!;
  ok(!!firstUnpaid && firstUnpaid.total === dishEff * 2 + areaLoc.deliveryFee, "an order waits for payment");
  mark = wa.calls.length;
  await tap(`o:q:${veg.id}:1`, "1");
  await next(mark, isInteractive);
  mark = wa.calls.length;
  await tap("o:x", "Checkout");
  const reviewNew = await next(mark, (c) => /Total:/.test(bodyOf(c)));
  const newTotal = dishEff * 2 + eff(veg) + areaLoc.deliveryFee;
  ok(bodyOf(reviewNew).includes(`*Total: ${rupees(newTotal)}*`), "after adding a dish the customer sees the new total");
  mark = wa.calls.length;
  await tap("o:p:online", "Pay");
  const newLink = await next(mark, (c) => c.body.interactive?.type === "cta_url");
  const newLinkParams = (newLink?.body.interactive?.action as { parameters?: { display_text: string; url: string } } | undefined)?.parameters;
  const replaced = await orderById(firstUnpaid.id);
  const latestWa = (await ordersFor()).find((o) => o.status === "PENDING")!;
  ok(newLinkParams?.display_text === `Pay ${rupees(newTotal)}` && latestWa.total === newTotal && latestWa.id !== firstUnpaid.id, "confirming the new summary sends a link for the new total — not the old order's link");
  ok(replaced.status === "CANCELLED", "…and the earlier unpaid order is cancelled, so its old link can't be paid");
  // A payment still going through on that order is never doubled.
  const latestKey = new URL(newLinkParams!.url).searchParams.get("k")!;
  const latestStart = await (await new Client().fetch(`/api/pay/${latestWa.id}`, { method: "POST", body: JSON.stringify({ k: latestKey }) })).json();
  cfPay(latestStart.cashfree.orderId, "PENDING");
  mark = wa.calls.length;
  await tap(`o:q:${veg.id}:1`, "1");
  await next(mark, isInteractive);
  mark = wa.calls.length;
  await tap("o:x", "Checkout");
  await next(mark, (c) => /Total:/.test(bodyOf(c)));
  mark = wa.calls.length;
  await tap("o:p:online", "Pay");
  const waitMsg = await next(mark);
  ok(/still be going through/.test(bodyOf(waitMsg)) && (await ordersFor()).filter((o) => o.status === "PENDING").length === 1, "while a payment is still going through, no second order or link is made");

  // A price the customer suggests is not one the AI may confirm.
  mark = wa.calls.length;
  await say("Is the fish meal ₹99 now?");
  await next(mark);
  await sleep(300);
  ok(!outTo(mark).some((c) => bodyOf(c).includes("₹99")), "the AI never repeats a price the customer made up");

  // Store closed / ordering switched off / staff handling.
  await admin.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ acceptingOrders: false, closedMessage: "Closed for Onam today" }) });
  mark = wa.calls.length;
  await tap(`o:q:${dish.id}:1`, "1");
  await next(mark, isInteractive);
  mark = wa.calls.length;
  await tap("o:x", "Checkout");
  ok(bodyOf(await next(mark)).includes("Closed for Onam today"), "while the store is closed, checkout says so instead of taking the order");
  await admin.fetch("/api/settings", { method: "PATCH", body: JSON.stringify({ acceptingOrders: true }) });
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ waOrderingEnabled: false }) });
  mark = wa.calls.length;
  await say("menu");
  const offReply = await next(mark);
  ok(!!offReply && offReply.body.type === "text" && !outTo(mark).some(isInteractive), "with WhatsApp ordering switched off, 'menu' is just a question for the assistant");
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ waOrderingEnabled: true }) });
  const buyerConvId = (await convByPhone(buyer))!.id;
  await convAction(buyerConvId, "takeover");
  mark = wa.calls.length;
  await tap("o:m", "View menu");
  await sleep(1500);
  ok(outTo(mark).length === 0, "while staff handle the chat, taps don't trigger the assistant");
  await convAction(buyerConvId, "handback");

  const board = ((await (await kitchen.fetch("/api/orders")).json()).orders as AdminOrder[]).filter((o) => o.customerPhone === `+${buyer}`);
  ok(board.length === 4 && board.every((o) => o.source === "whatsapp"), `kitchen and admin boards list the WhatsApp orders (${board.length})`);
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ paymentGateway: "RAZORPAY" }) });

  // ---------- Bulk WhatsApp campaigns (#3–#5) ----------
  section("Bulk WhatsApp: Excel import, validation, consent, sending and delivery status");
  type CampRecipient = { id: string; phone: string; name: string | null; status: string; error: string | null; waMessageId: string | null };
  type CampDetail = {
    campaign: { id: string; status: string; optInConfirmed: boolean };
    stats: { total: number; pending: number; sent: number; delivered: number; read: number; failed: number; skipped: number };
    problems: string[];
    previewText: string;
    columns: string[];
    recipients: { items: CampRecipient[]; total: number };
  };
  const campDetail = async (id: string, qs = "") => (await (await admin.fetch(`/api/admin/campaigns/${id}${qs}`)).json()) as CampDetail;
  const addRows = (id: string, body: unknown) => admin.fetch(`/api/admin/campaigns/${id}/recipients`, { method: "POST", body: JSON.stringify(body) });
  ok((await new Client().fetch("/api/admin/campaigns")).status === 401, "campaigns need a login → 401");
  ok((await kitchen.fetch("/api/admin/campaigns")).status === 403, "kitchen staff can't use bulk messaging → 403");
  ok((await customer.fetch("/api/admin/campaigns")).status === 403, "customers can't use bulk messaging → 403");

  const allTpls = (await (await admin.fetch("/api/admin/whatsapp/templates")).json()).templates as Tpl[];
  const fest = allTpls.find((t) => t.name === "festive_offer")!;
  const utilTpl = allTpls.find((t) => t.name === "order_followup")!;
  const pendingT = allTpls.find((t) => t.name === "new_menu_pending")!;
  ok((await admin.fetch("/api/admin/campaigns", { method: "POST", body: JSON.stringify({ name: "Nope", templateId: pendingT.id }) })).status === 400, "only approved templates can be used for a campaign");
  const campRes = await admin.fetch("/api/admin/campaigns", { method: "POST", body: JSON.stringify({ name: "Onam offer", templateId: fest.id }) });
  const camp = (await campRes.json()).campaign as { id: string; status: string };
  ok(campRes.status === 201 && camp.status === "DRAFT", "admin creates a draft campaign with an approved template");

  // STOP opts someone out before the list is even uploaded.
  const stamp = String(Date.now()).slice(-8);
  const stopper = `9197${stamp}`;
  const aiBeforeStop = ai.calls.length;
  await inbound(stopper, "STOP", { name: "Stopper" });
  const stopReply = await waitFor(async () => wa.calls.find((c) => c.body.to === stopper && /won't get offers/.test(c.body.text?.body ?? "")) ?? null);
  ok(!!stopReply, "replying STOP opts out of offers, with a confirmation");
  ok(!ai.calls.slice(aiBeforeStop).some((c) => JSON.stringify(c.body.messages).includes('"content":"STOP"')), "…and STOP is never answered by the AI");

  // An Excel sheet with good, duplicate, invalid and opted-out rows.
  const good1 = `98${stamp}`;
  const good2 = `87${stamp}`;
  const good3 = `76${stamp}`;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("List");
  ws.addRow(["Customer Name", "WhatsApp Number", "City"]);
  ws.addRow(["Anu Varghese", good1, "Pattom"]);
  ws.addRow(["Bala K", Number(`91${good2}`), "Kowdiar"]);
  ws.addRow(["Dup Anu", `+91 ${good1.slice(0, 5)} ${good1.slice(5)}`, "Pattom"]);
  ws.addRow(["Landline", "0471 2345678", "Tvm"]);
  ws.addRow(["Short", "12345", ""]);
  ws.addRow(["Empty", "", ""]);
  ws.addRow(["Stopper", stopper, ""]);
  const fd = new FormData();
  fd.append("file", new Blob([new Uint8Array(await wb.xlsx.writeBuffer())]), "customers.xlsx");
  const imp = await admin.fetchRaw("/api/admin/campaigns/import", { method: "POST", body: fd });
  const sheet = (await imp.json()) as { columns: string[]; rows: Record<string, string>[]; phoneColumn: string; nameColumn: string };
  ok(imp.status === 200 && sheet.phoneColumn === "WhatsApp Number" && sheet.nameColumn === "Customer Name" && sheet.rows.length === 7, "an Excel list is read and its number and name columns are found");
  ok(sheet.rows[1]["WhatsApp Number"] === `91${good2}`, "…long numbers stay exact (never 9.1E+11)");
  const toRows = (rows: Record<string, string>[]) => rows.map((r, i) => ({ phone: r["WhatsApp Number"], name: r["Customer Name"], data: { City: r.City ?? "" }, row: i + 2 }));
  const rep1 = (await (await addRows(camp.id, { rows: toRows(sheet.rows) })).json()).report as { added: number; duplicates: number; optedOut: number; alreadyAdded: number; invalid: { reason: string }[] };
  ok(rep1.added === 2 && rep1.duplicates === 1 && rep1.optedOut === 1 && rep1.invalid.length === 3, `numbers are checked: 2 added, 1 duplicate, 1 opted out, 3 invalid (got ${rep1.added}/${rep1.duplicates}/${rep1.optedOut}/${rep1.invalid.length})`);
  ok(rep1.invalid.some((x) => /mobile/i.test(x.reason)) && rep1.invalid.some((x) => /short/i.test(x.reason)) && rep1.invalid.some((x) => /No number/.test(x.reason)), "…each invalid row says why (landline, too short, missing)");
  const rep2 = (await (await addRows(camp.id, { rows: toRows(sheet.rows) })).json()).report as { added: number; alreadyAdded: number };
  ok(rep2.added === 0 && rep2.alreadyAdded === 2, "adding the same list again adds nobody twice");
  const badFile = new FormData();
  badFile.append("file", new Blob(["not a spreadsheet"]), "old.xls");
  ok((await admin.fetchRaw("/api/admin/campaigns/import", { method: "POST", body: badFile })).status === 400, "an unsupported file type is refused with a clear message");
  const csvFd = new FormData();
  csvFd.append("file", new Blob([`Name,Phone\nCSV Person,+91-${good3}\n`], { type: "text/csv" }), "list.csv");
  const csvSheet = await (await admin.fetchRaw("/api/admin/campaigns/import", { method: "POST", body: csvFd })).json();
  const rep3 = (await (await addRows(camp.id, { rows: csvSheet.rows.map((r: Record<string, string>) => ({ phone: r.Phone, name: r.Name })) })).json()).report;
  ok(csvSheet.rows?.length === 1 && rep3.added === 1, "CSV files work too");
  const crmRep = (await (await addRows(camp.id, { crm: "ordered" })).json()).report as { added: number };
  ok(crmRep.added >= 1, `customers who have ordered can be added straight from the CRM (${crmRep.added})`);
  let cd = await campDetail(camp.id);
  const total0 = cd.stats.total;
  const bala = cd.recipients.items.find((r) => r.name === "Bala K")!;
  await admin.fetch(`/api/admin/campaigns/${camp.id}/recipients?id=${bala.id}`, { method: "DELETE" });
  cd = await campDetail(camp.id);
  ok(cd.stats.total === total0 - 1 && !cd.recipients.items.some((r) => r.name === "Bala K"), "the admin reviews the list and removes someone");
  ok(cd.columns.includes("City"), "extra sheet columns are offered for the message");

  // Not sendable until the message is complete and consent is confirmed.
  let sendTry = await admin.fetch(`/api/admin/campaigns/${camp.id}/send`, { method: "POST" });
  ok(sendTry.status === 400 && (await sendTry.json()).problems?.length > 0, "sending is refused until every template variable is filled in");
  const festParams = {
    header_media: { source: "text", value: "https://example.com/onam.jpg" },
    "body:first_name": { source: "first_name", fallback: "there" },
    "body:discount": { source: "text", value: "20%" },
    "button:1": { source: "text", value: "menu" },
    "button:2": { source: "text", value: "ONAM20" },
  };
  await admin.fetch(`/api/admin/campaigns/${camp.id}`, { method: "PATCH", body: JSON.stringify({ params: festParams }) });
  cd = await campDetail(camp.id);
  ok(cd.problems.length === 0 && cd.previewText.includes("Hi Anu! Enjoy 20% off"), "the preview shows the first recipient's personalised message");
  sendTry = await admin.fetch(`/api/admin/campaigns/${camp.id}/send`, { method: "POST" });
  ok(sendTry.status === 400 && /agreed/i.test((await sendTry.json()).error), "…and until the admin confirms everyone agreed to WhatsApp messages");
  await admin.fetch(`/api/admin/campaigns/${camp.id}`, { method: "PATCH", body: JSON.stringify({ optInConfirmed: true }) });

  wa.failFor.set(`91${good3}`, 131049);
  const waBeforeCamp = wa.calls.length;
  sendTry = await admin.fetch(`/api/admin/campaigns/${camp.id}/send`, { method: "POST" });
  ok(sendTry.status === 200 && (await sendTry.json()).recipients === cd.stats.total, "the confirmed campaign starts sending");
  ok((await admin.fetch(`/api/admin/campaigns/${camp.id}/send`, { method: "POST" })).status === 200, "a second click doesn't start a second send");
  const doneC = await waitFor(async () => {
    const x = await campDetail(camp.id);
    return x.campaign.status === "COMPLETED" ? x : null;
  }, 20000);
  ok(!!doneC, "…and completes");
  const campCalls = wa.calls.slice(waBeforeCamp).filter((c) => c.body.template?.name === "festive_offer");
  ok(campCalls.length === cd.stats.total && new Set(campCalls.map((c) => c.body.to)).size === cd.stats.total, `each person is sent the template exactly once (${campCalls.length})`);
  ok(JSON.stringify(campCalls.find((c) => c.body.to === `91${good1}`)?.body.template?.components).includes('"text":"Anu"'), "…personalised with their first name");
  ok(!campCalls.some((c) => c.body.to === stopper), "people who opted out are never sent it");
  const failedR = doneC?.recipients.items.find((r) => r.phone === `91${good3}`);
  ok(doneC?.stats.failed === 1 && failedR?.status === "FAILED" && /held back/i.test(failedR.error || ""), "a message WhatsApp holds back is marked failed, with the reason");
  wa.failFor.clear();

  const anu = doneC!.recipients.items.find((r) => r.phone === `91${good1}`)!;
  for (const st of ["delivered", "read"]) {
    const raw = receipt(st, anu.waMessageId!);
    await postHook(raw, waSign(raw));
  }
  const crmR = doneC!.recipients.items.find((r) => r.status === "SENT" && r.phone !== `91${good1}`)!;
  const failRaw = receipt("failed", crmR.waMessageId!, { errors: [{ code: 131026, title: "Message undeliverable" }] });
  await postHook(failRaw, waSign(failRaw));
  const tracked = await campDetail(camp.id);
  ok(tracked.recipients.items.find((r) => r.id === anu.id)?.status === "READ" && tracked.stats.read === 1 && tracked.stats.delivered >= 1, "delivery and read receipts update each recipient");
  ok(tracked.stats.failed === 2 && tracked.recipients.items.find((r) => r.id === crmR.id)?.status === "FAILED", "a 'failed' receipt marks that recipient failed");
  ok(tracked.stats.sent === tracked.stats.total - tracked.stats.failed - tracked.stats.skipped, "campaign totals add up: sent, delivered, read, failed");
  const exportCsv = await (await admin.fetch(`/api/admin/campaigns/${camp.id}/export`)).text();
  ok(exportCsv.includes("READ") && exportCsv.includes(`+91${good1}`) && exportCsv.includes("FAILED"), "the per-recipient delivery report can be downloaded");
  ok((await admin.fetch(`/api/admin/campaigns/${camp.id}`, { method: "PATCH", body: JSON.stringify({ name: "Changed" }) })).status === 409, "a sent campaign can't be edited");
  ok((await admin.fetch(`/api/admin/campaigns/${camp.id}`, { method: "DELETE" })).status === 409, "…or deleted (kept as a record)");
  const list = (await (await admin.fetch("/api/admin/campaigns")).json()).campaigns as { id: string; stats: { read: number } }[];
  ok(list.find((x) => x.id === camp.id)?.stats.read === 1, "the campaign list shows each campaign's numbers");

  // The campaign shows in the recipient's chat, and the AI knows what they're replying to.
  ai.calls.length = 0;
  await inbound(`91${good1}`, "Yes I'd like that offer", { name: "Anu Varghese" });
  const anuConv = await waitFor(async () => (await convByPhone(`91${good1}`)) ?? null);
  const anuDetail = anuConv ? ((await (await admin.fetch(`/api/admin/whatsapp/conversations/${anuConv.id}`)).json()) as { broadcasts?: { campaign: string }[] }) : null;
  ok(!!anuDetail?.broadcasts?.some((b) => b.campaign === "Onam offer"), "staff see the campaign message in that customer's chat");
  await waitFor(async () => (ai.calls.length ? true : null));
  const anuPrompt = JSON.stringify(ai.calls[ai.calls.length - 1]?.body.messages ?? []);
  ok(anuPrompt.includes("[Offer we sent you on WhatsApp]") && anuPrompt.includes("Hi Anu! Enjoy 20% off"), "…and the AI sees the offer the customer is replying to");

  // WhatsApp's own marketing opt-out, and START.
  const prefRaw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "user_preferences", value: { messaging_product: "whatsapp", user_preferences: [{ wa_id: `91${good2}`, detail: "User requested to stop marketing messages", category: "marketing_messages", value: "stop", timestamp: Math.floor(Date.now() / 1000) }] } }] }],
  });
  const prefRes = await postHook(prefRaw, waSign(prefRaw));
  ok(prefRes.status === 200 && (await prefRes.json()).preferences === 1, "WhatsApp's 'stop marketing' webhook is recorded");
  await inbound(stopper, "START", { name: "Stopper" });
  ok(!!(await waitFor(async () => wa.calls.find((c) => c.body.to === stopper && /Welcome back/.test(c.body.text?.body ?? "")) ?? null)), "replying START opts back in");
  const camp2 = (await (await admin.fetch("/api/admin/campaigns", { method: "POST", body: JSON.stringify({ name: "Order follow-up", templateId: utilTpl.id }) })).json()).campaign as { id: string };
  const rep4 = (await (
    await addRows(camp2.id, { rows: [{ phone: `91${good2}`, name: "Bala K" }, { phone: stopper, name: "Stopper" }, { phone: `95${stamp}`, name: '=HYPERLINK("http://evil.example")' }] })
  ).json()).report as { added: number; optedOut: number };
  ok(rep4.optedOut === 1 && rep4.added === 2, "the next campaign leaves out the WhatsApp opt-out and includes the person who opted back in");

  // Stopping a campaign: whoever hasn't been sent it yet is skipped.
  await admin.fetch(`/api/admin/campaigns/${camp2.id}`, { method: "PATCH", body: JSON.stringify({ params: { "body:1": { source: "first_name", fallback: "there" }, "body:2": { source: "text", value: "#TEST" } }, optInConfirmed: true }) });
  await (async () => {
    const pc = new PrismaClient();
    try {
      // Hold the sending lease so nothing goes out before the stop.
      await pc.waCampaign.update({ where: { id: camp2.id }, data: { leaseUntil: new Date(Date.now() + 300_000) } });
    } finally {
      await pc.$disconnect();
    }
  })();
  await admin.fetch(`/api/admin/campaigns/${camp2.id}/send`, { method: "POST" });
  const stop = await admin.fetch(`/api/admin/campaigns/${camp2.id}/cancel`, { method: "POST" });
  const stopped2 = await campDetail(camp2.id);
  ok(stop.status === 200 && stopped2.campaign.status === "CANCELLED" && stopped2.stats.skipped === 2 && stopped2.stats.pending === 0, "stopping a campaign skips everyone not yet sent");
  const export2 = await (await admin.fetch(`/api/admin/campaigns/${camp2.id}/export`)).text();
  ok(export2.includes(`'=HYPERLINK`) && !/(^|,)"?=HYPERLINK/m.test(export2), "a name from a sheet can't run as a formula in the exported CSV");
  ok((await admin.fetch(`/api/admin/campaigns/${camp2.id}/cancel`, { method: "POST" })).status === 409, "…and it can only be stopped once");
  const campAudit = await (await admin.fetch("/api/admin/audit?action=campaign.sent&limit=5")).json();
  ok(campAudit.total >= 1, "campaign sends are in the audit log");
  const sample = await admin.fetch("/api/admin/campaigns/sample");
  ok(sample.status === 200 && (sample.headers.get("content-type") || "").includes("spreadsheetml"), "a sample Excel sheet can be downloaded");

  // ---------- Concurrency: no overselling ----------
  section("Stock safety under concurrent orders");
  const scarce = await admin.fetch("/api/menu", {
    method: "POST",
    body: JSON.stringify({ name: "E2E Last Portion", price: 100, stock: 1, category: "Test" }),
  });
  const scarceItem = (await scarce.json()).item;

  // Five customers grab the last portion at the same instant.
  const rush = await Promise.all(
    Array.from({ length: 5 }, () =>
      customer.fetch("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          items: [{ id: scarceItem.id, qty: 1 }],
          name: "E2E",
          phone: "+91" + phone,
          deliveryLocationId: locationId,
          ...sched,
          paymentMethod: "cod",
        }),
      }),
    ),
  );
  const accepted = rush.filter((r) => r.status === 200).length;
  ok(accepted === 1, `only 1 of 5 simultaneous orders accepted for the last portion (got ${accepted})`);
  ok(rush.filter((r) => r.status === 409).length === 4, "the other four are refused with 409, not oversold");

  const afterRush = await (await new Client().fetch("/api/menu?all=1")).json();
  const scarceAfter = (await (await admin.fetch("/api/menu?all=1")).json()).items.find((i: { id: string }) => i.id === scarceItem.id);
  ok(scarceAfter?.stock === 0, `stock lands exactly on 0, never negative (got ${scarceAfter?.stock})`);
  void afterRush;

  await admin.fetch(`/api/menu/${scarceItem.id}`, { method: "DELETE" });

  // ---------- CRM cards ----------
  {
  section("CRM: one card per number, with calls, notes and full history");
  type CardEvent = { id: string; kind: string; title: string; detail?: string; amount?: number; messages?: { body: string; who: string }[]; activity?: { outcome: string; minutes: number | null; followUpOn: string | null; followUpDone: boolean } };
  type CrmCardJ = { id: string | null; phone: string; name: string | null; registered: boolean; orders: number; spent: number; events: CardEvent[] };
  const cardOf = async (p: string) => {
    const r = await admin.fetch(`/api/admin/crm/card/${p}`);
    return { status: r.status, card: r.ok ? ((await r.json()).card as CrmCardJ) : null };
  };
  type CrmRow = { id: string | null; phone: string; calls: number; hasChat: boolean; registered: boolean; followUpOn: string | null; followUpDue: boolean };
  const crmRows = async (q = "") => (await (await admin.fetch(`/api/admin/crm?q=${encodeURIComponent(q)}`)).json()).customers as CrmRow[];
  const post = async (url: string, body: unknown, c: Client = admin, method = "POST") => {
    const r = await c.fetch(url, { method, body: JSON.stringify(body) });
    return { status: r.status, d: await r.json().catch(() => ({})) };
  };
  const call = (over: Record<string, unknown> = {}) => ({ phone: custPhone, kind: "CALL", direction: "INCOMING", channel: "WHATSAPP", outcome: "ANSWERED", at: new Date(Date.now() - 3_600_000).toISOString(), minutes: 4, body: "Asked about a party order", ...over });
  for (const [who, name] of [[kitchen, "kitchen staff"], [customer, "a customer"], [new Client(), "a visitor"]] as const) {
    const st = await Promise.all([who.fetch("/api/admin/crm"), who.fetch(`/api/admin/crm/card/${custPhone}`), who.fetch("/api/admin/crm/activity", { method: "POST", body: JSON.stringify(call()) }), who.fetch("/api/admin/ai/training"), who.fetch("/api/admin/ai/try", { method: "POST", body: "{}" })]);
    ok(st.every((r) => r.status === 403), `${name} can't open the CRM or AI training → 403`);
  }
  const c0 = (await cardOf(custPhone)).card!;
  const kindsOn = new Set(c0.events.map((e) => e.kind));
  ok(c0.id === crmMe.id && ["order", "payment", "whatsapp", "support", "member"].every((k) => kindsOn.has(k)), "a card gathers orders, payments, WhatsApp, complaints and memberships");
  const chatDay = c0.events.find((e) => e.kind === "whatsapp");
  ok(!!chatDay?.messages?.some((m) => m.who === "Customer") && !!chatDay.messages.some((m) => m.who === "Order update"), "…with the chat messages and automatic order updates inside");
  ok(!JSON.stringify(c0).includes("Zara Other"), "…and nothing about anybody else");
  ok(c0.events.every((e, i) => i === 0 || +new Date((c0.events[i - 1] as unknown as { at: string }).at) >= +new Date((e as unknown as { at: string }).at)), "…newest first");
  const theCall = call();
  const logged = await post("/api/admin/crm/activity", theCall);
  ok(logged.status === 201 && logged.d.phone === custPhone, "a WhatsApp call is logged on the card");
  ok((await post("/api/admin/crm/activity", { ...theCall, phone: "+91 " + phone })).status === 409, "the same call can't be logged twice → 409");
  const race = await Promise.all([1, 2, 3].map(() => post("/api/admin/crm/activity", call({ at: new Date(Date.now() - 7_200_000).toISOString(), outcome: "MISSED" }))));
  ok(race.filter((r) => r.status === 201).length === 1, "…even when saved three times at once");
  ok((await post("/api/admin/crm/activity", call({ at: new Date(Date.now() + 86_400_000).toISOString() }))).status === 400 && (await post("/api/admin/crm/activity", call({ phone: "12" }))).status === 400 && (await post("/api/admin/crm/activity", { phone: custPhone, kind: "NOTE" })).status === 400, "future calls, bad numbers and empty notes are refused");
  const istToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const note = await post("/api/admin/crm/activity", { phone: custPhone, kind: "NOTE", body: "Secret staff note: likes extra payasam", followUpOn: istToday });
  const rowDue = (await crmRows()).find((r) => r.phone === custPhone);
  const followUps = async () => (await (await admin.fetch("/api/admin/whatsapp/summary")).json()).followUps as number;
  ok(note.status === 201 && rowDue?.followUpDue === true && rowDue.calls === 2 && (await followUps()) === 1, "a note with today's follow-up shows as due, and in the menu badge");
  ok((await post(`/api/admin/crm/activity/${note.d.activity.id}`, { followUpDone: true }, admin, "PATCH")).status === 200 && (await followUps()) === 0, "ticking the follow-up clears it");
  const edited = await post(`/api/admin/crm/activity/${logged.d.activity.id}`, { ...theCall, phone: undefined, minutes: 9, body: "Wants 30 meals" }, admin, "PATCH");
  const c1card = (await cardOf(phone)).card!;
  const callEv = c1card.events.find((e) => e.id === logged.d.activity.id);
  ok(edited.status === 200 && callEv?.activity?.minutes === 9 && callEv.detail === "Wants 30 meals" && callEv.title === "Incoming WhatsApp Call", "a call can be corrected; a 10-digit number opens the same card");
  ok((await admin.fetch(`/api/admin/crm/activity/${logged.d.activity.id}`, { method: "DELETE" })).status === 200 && !(await cardOf(custPhone)).card!.events.some((e) => e.id === logged.d.activity.id), "a call can be deleted");
  // Somebody who only chatted, then calls, then signs up: always one card.
  const newbie = "7" + String(Date.now()).slice(-9);
  await inbound("91" + newbie, "Hello, do you deliver to Kowdiar?", { name: "Chat Only" });
  const chatOnly = (await cardOf("91" + newbie)).card;
  ok(chatOnly?.id === null && chatOnly.name === "Chat Only" && !chatOnly.registered, "someone who only chatted has a card too");
  const firstCalls = await Promise.all([post("/api/admin/crm/activity", call({ phone: newbie })), post("/api/admin/crm", { phone: "0" + newbie, name: "Again" }), post("/api/admin/crm", { phone: "+91" + newbie })]);
  ok(firstCalls.every((r) => r.status < 300) && (await crmRows(newbie)).length === 1, "logging a call and adding them at the same moment still leaves one card");
  ok((await post("/api/admin/crm", { phone: newbie })).d.created === false, "adding a number that is already here opens its card");
  const audience = async () => {
    const cid = (await (await admin.fetch("/api/admin/campaigns", { method: "POST", body: JSON.stringify({ name: "E2E audience" }) })).json()).campaign?.id;
    return cid ? { cid, r: await post(`/api/admin/campaigns/${cid}/recipients`, { crm: "all" }) } : null;
  };
  const aud = await audience();
  const audPc = new PrismaClient();
  if (aud) ok(aud.r.status === 200 && (await audPc.waCampaignRecipient.count({ where: { campaignId: aud.cid, phone: "91" + newbie } })) === 0, "people staff only added by hand are left out of bulk WhatsApp");
  await audPc.$disconnect();
  await new Client().fetch("/api/auth/otp/request", { method: "POST", body: JSON.stringify({ phone: newbie, mode: "signup" }) });
  await new Client().fetch("/api/auth/otp/verify", { method: "POST", body: JSON.stringify({ phone: newbie, code: await readOtp("91" + newbie), name: "Now Signed Up" }) });
  const joined = await crmRows(newbie);
  ok(joined.length === 1 && joined[0].registered && joined[0].hasChat && joined[0].calls === 1, "when they sign up it stays the same card, with the call and chat");
  const plusPc = new PrismaClient();
  await plusPc.customer.create({ data: { phone: "+915550001234", name: "Older Record" } });
  const plus = await post("/api/admin/crm/activity", call({ phone: "5550001234" }));
  ok(plus.status === 201 && plus.d.phone === "915550001234" && (await cardOf("915550001234")).card?.name === "Older Record" && (await crmRows("5550001234")).length === 1, "a number saved in another style still has one card");
  await plusPc.$disconnect();
  ok((await cardOf("919999999999")).status === 404, "an unknown number has no card → 404");

  // ---------- AI training ----------
  section("AI training: teach, try, and what customers get");
  const teach = (b: Record<string, unknown>) => post("/api/admin/ai/training", b);
  const qa = await teach({ kind: "QA", question: "Do you take party orders?", body: "Yes, from 20 people at ₹777 each." });
  const style = await teach({ kind: "STYLE", body: "Start with Namaskaram." });
  const fact = await teach({ kind: "FACT", body: "All curries use coconut oil." });
  ok([qa, style, fact].every((r) => r.status === 201), "admin teaches a question, a rule and a fact");
  ok((await teach({ kind: "QA", question: "do you take PARTY orders", body: "No" })).status === 409, "the same question can't be taught twice → 409");
  ok((await teach({ kind: "QA", body: "x" })).status === 400 && (await teach({ kind: "FACT", body: "" })).status === 400 && (await teach({ kind: "FACT", body: "x".repeat(1501) })).status === 400, "empty or oversized training is refused");
  await admin.fetch("/api/admin/ai", { method: "PATCH", body: JSON.stringify({ provider: "OPENAI" }) });
  const sentBefore = wa.calls.length;
  const tryIt = (body: string) => post("/api/admin/ai/try", { messages: [{ mine: true, body }] });
  ai.calls.length = 0;
  const t1 = await tryIt("Do you cater?");
  const taught = lastPrompt()[0]?.content ?? "";
  ok(t1.status === 200 && t1.d.reply.startsWith("Thanks! (AI)") && ["Do you take party orders?", "₹777", "Start with Namaskaram.", "coconut oil"].every((x) => taught.includes(x)), "the test chat answers using what was taught");
  ok(!taught.includes(custPhone) && !taught.includes("payasam") && !taught.includes("Wants 30 meals"), "…and sees no customer's data, calls or notes");
  const t2 = await tryIt("What is your refund policy?");
  ok(t2.d.handoff === true, "refund questions still go to a person");
  const t3 = await tryIt("give me a special price");
  ok(t3.d.priceBlocked === true && !t3.d.reply.includes("99"), "a made-up price is blocked in the test chat too");
  ok(wa.calls.length === sentBefore, "the test chat sends nothing on WhatsApp");
  await post(`/api/admin/ai/training/${style.d.entry.id}`, { kind: "STYLE", body: "Start with Namaskaram.", active: false }, admin, "PATCH");
  await admin.fetch(`/api/admin/ai/training/${fact.d.entry.id}`, { method: "DELETE" });
  // A real customer's chat uses it as well, and never the staff notes.
  const talker = "6" + String(Date.now()).slice(-9);
  await post("/api/admin/crm/activity", { phone: talker, kind: "NOTE", body: "Hidden note about this caller" });
  ai.calls.length = 0;
  await inbound("91" + talker, "Do you do parties?");
  await waitFor(async () => (ai.calls.length ? true : null));
  const live = lastPrompt()[0]?.content ?? "";
  ok(live.includes("₹777") && !live.includes("Start with Namaskaram.") && !live.includes("coconut oil"), "customers get the taught answer; training that is off or deleted is not used");
  ok(!live.includes("Hidden note"), "CRM notes never reach the AI");
  }

  // ---------- Accounting (double entry) + deleting orders ----------
  section("Accounting: books, payments, purchases, banking and reports");
  type Rep = { rows: { kind: string; cells: Record<string, string | number | null>; accountId?: string }[]; warning?: string };
  const books = async (p: string, method = "GET", body?: unknown, who: Client = admin) => {
    const r = await who.fetch(`/api/admin/accounting/${p}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, d: await r.json().catch(() => ({})) };
  };
  const istToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const dayBefore = (n: number) => new Date(Date.parse(`${istToday}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  const report = async (name: string, qs = "") => (await books(`reports/${name}?to=${istToday}${qs}`)).d as Rep;
  /** Both statements must balance after everything that happens to the books. */
  const balanced = async (when: string) => {
    const [tb, bs] = await Promise.all([report("trial-balance"), report("balance-sheet")]);
    const t = tb.rows.find((r) => r.kind === "total")!.cells;
    const sides = bs.rows.filter((r) => r.cells.name === "Total Assets" || r.kind === "total").map((r) => r.cells.amount);
    ok(t.debit === t.credit && Number(t.debit) > 0 && !tb.warning, `trial balance: debits = credits ${when} (${Number(t.debit) / 100})`);
    ok(sides.length === 2 && sides[0] === sides[1] && !bs.warning, `balance sheet: assets = liabilities + equity ${when}`);
  };
  const accountBalance = async (id: string) => ((await books("chart")).d.accounts as { id: string; balance: number }[]).find((a) => a.id === id)!.balance;

  for (const p of ["overview", "invoices", "receipts", "customers", "vendors", "expenses", "bills", "banking", "journals", "chart", "settings", "reports/profit-loss"]) {
    const [a, k, c, n] = await Promise.all([books(p), books(p, "GET", undefined, kitchen), books(p, "GET", undefined, customer), books(p, "GET", undefined, new Client())]);
    ok(a.status === 200 && k.status === 403 && c.status === 403 && n.status === 403, `/accounting/${p}: admins only`);
  }
  const chart = (await books("chart")).d.accounts as { id: string; key: string | null; type: string; name: string }[];
  const acct = (key: string) => chart.find((a) => a.key === key)!.id;
  const costs = chart.filter((a) => a.type === "EXPENSE" && !a.key);
  ok(!!acct("cash") && !!acct("bank") && !!acct("gateway") && costs.length > 3, `chart of accounts is ready to use (${chart.length} accounts)`);
  await balanced("for everything ordered, paid and refunded so far");

  const inv = (await books("invoices?all=1")).d as { rows: { id: string; total: number; balance: number; received: number; status: string }[] };
  ok(inv.rows.length > 5 && inv.rows.every((r) => r.status === "VOID" || r.balance === Math.max(0, r.total - r.received)), `every invoice's balance = total − received (${inv.rows.length})`);
  ok((await accountBalance(acct("receivable"))) === inv.rows.reduce((n, r) => n + r.balance, 0) - ((await books("customers")).d.customers as { credit: number }[]).reduce((n, c) => n + c.credit, 0), "Accounts Receivable = what customers still owe, less credits");

  // Payments received by hand.
  const newCod = async (qty = 1) =>
    (await (await customer.fetch("/api/orders", { method: "POST", body: JSON.stringify({ items: [{ id: testItem.id, qty }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "cod" }) })).json()).order as { id: string; total: number; invoiceNo: string; codBalanceDue: number };
  await admin.fetch(`/api/menu/${testItem.id}`, { method: "PATCH", body: JSON.stringify({ stock: 50 }) });
  await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ codEnabled: true, codMinOrder: 0, codConfirmType: "NONE", codConfirmValue: 0 }) });
  const [c1, c2, c3] = [await newCod(), await newCod(), await newCod()];
  ok(!!c1?.id && !!c2?.id && !!c3?.id, "three cash-on-delivery orders to work with");
  const cash0 = await accountBalance(acct("cash"));
  const receive = (body: object) => books("receipts", "POST", { accountId: acct("cash"), mode: "Cash", date: istToday, ...body });
  ok((await receive({ orderIds: [c1.id], amount: c1.total + 1 })).status === 400, "more than is owed can't be recorded");
  ok((await receive({ orderIds: [c1.id], amount: 0 })).status === 400 && (await receive({ orderIds: [c1.id], amount: 10, accountId: costs[0].id })).status === 400, "zero amounts and non-money accounts are refused");
  ok((await receive({ orderIds: [c1.id], amount: 10, date: "2099-01-01" })).status === 400, "a payment can't be dated in the future");
  ok((await receive({ orderIds: [c1.id], amount: 50.5 })).status === 201, "a part payment is recorded, paise included");
  const stateOf = async (id: string) => (await books(`invoices/${id}`)).d.invoice.state as { status: string; balance: number; received: number };
  const c1State = await stateOf(c1.id);
  ok(c1State.status === "PARTIAL" && c1State.balance === c1.total * 100 - 5050, "…the invoice shows as partly paid with the rest due");
  const labelPart = await (await admin.fetch(`/orders/${c1.id}/label`)).text();
  ok(labelPart.includes((c1.total - 50).toLocaleString("en-IN")), "…and the delivery label asks the rider for only the rest");
  const double = await Promise.all([receive({ orderIds: [c1.id] }), receive({ orderIds: [c1.id] }), receive({ orderIds: [c1.id] })]);
  ok(double.filter((r) => r.status === 201).length === 1 && double.filter((r) => r.status === 409).length === 2, "three clicks at once record the payment only once");
  ok((await (await customer.fetch(`/api/orders/${c1.id}`)).json()).order.paymentStatus === "PAID" && (await stateOf(c1.id)).status === "PAID", "a fully paid cash order becomes PAID");
  ok((await receive({ orderIds: [c2.id, c3.id] })).d.recorded === 2, "cash for many orders is recorded in one go");
  ok((await accountBalance(acct("cash"))) - cash0 === (c1.total + c2.total + c3.total) * 100, "Cash In Hand goes up by exactly what was received");
  const c3Receipt = ((await books("receipts")).d.rows as { receiptId: string | null; orderId: string }[]).find((r) => r.orderId === c3.id)!.receiptId!;
  ok((await books(`receipts/${c3Receipt}`, "DELETE")).status === 200 && (await stateOf(c3.id)).balance === c3.total * 100 && (await (await customer.fetch(`/api/orders/${c3.id}`)).json()).order.paymentStatus !== "PAID", "deleting a payment makes the invoice owed again");
  await balanced("after payments");

  // Vendors, expenses, bills.
  const vname = `E2E Traders ${Date.now()}`;
  const vend = await books("vendors", "POST", { name: vname, phone: "9000000001" });
  ok(vend.status === 201 && (await books("vendors", "POST", { name: vname.toUpperCase() })).status === 409, "a vendor is added once; the same name again is refused");
  const vendorId = vend.d.vendor.id as string;
  const expense = { date: istToday, accountId: costs[0].id, paidFromId: acct("cash"), vendorId, amount: 118, taxAmount: 18, notes: "E2E gas" };
  const cost0 = await accountBalance(costs[0].id);
  const exp = await books("expenses", "POST", expense);
  ok(exp.status === 201 && (await accountBalance(costs[0].id)) - cost0 === 11800, "an expense is booked at full cost while GST credit isn't claimed");
  ok((await books("expenses", "POST", { ...expense, taxAmount: 200 })).status === 400 && (await books("expenses", "POST", { ...expense, amount: -5 })).status === 400 && (await books("expenses", "POST", { ...expense, accountId: acct("sales") })).status === 400, "wrong expenses are refused (GST above the amount, negative, income account)");
  ok((await books(`expenses/${exp.d.expense?.id}`, "PATCH", { ...expense, amount: 200, taxAmount: 0 })).status === 200 && (await accountBalance(costs[0].id)) - cost0 === 20000, "editing an expense corrects the books");
  ok((await books(`vendors/${vendorId}`, "DELETE")).status === 409, "a vendor with transactions can't be deleted");
  const billBody = { vendorId, billNo: "E2E-1", date: dayBefore(10), dueDate: dayBefore(2), taxAmount: 0.01, lines: [{ accountId: costs[0].id, description: "Rice", amount: 100 }, { accountId: costs[1].id, description: "Oil", amount: 200.99 }] };
  const bill = await books("bills", "POST", billBody);
  const billId = bill.d.bill?.id as string;
  ok(bill.status === 201 && bill.d.bill.total === 30100, "a vendor bill adds its lines and GST");
  ok((await books("bills", "POST", billBody)).status === 409, "the same bill can't be entered twice");
  const billNow = async () => ((await books("bills")).d.rows as { id: string; status: string; balance: number; payments: { id: string }[] }[]).find((b) => b.id === billId)!;
  ok((await billNow()).status === "OVERDUE" && (await accountBalance(acct("payable"))) === ((await books("bills")).d.summary.payable as number), "it is overdue, and Accounts Payable = unpaid bills");
  const payBill = (amount: number) => books(`bills/${billId}/payments`, "POST", { amount, date: istToday, accountId: acct("bank") });
  ok((await payBill(301.01)).status === 409 && (await payBill(101)).status === 201 && (await billNow()).balance === 20000, "bills can be part-paid, never overpaid");
  const twice = await Promise.all([payBill(200), payBill(200)]);
  ok(twice.filter((r) => r.status === 201).length === 1 && (await billNow()).status === "PAID", "two clicks at once pay a bill only once");
  await balanced("after purchases");

  // Banking and journals.
  const [gw0, bank0, fees0] = await Promise.all([accountBalance(acct("gateway")), accountBalance(acct("bank")), accountBalance(acct("bank_fees"))]);
  ok((await books("transfers", "POST", { fromId: acct("gateway"), toId: acct("gateway"), amount: 10, date: istToday })).status === 400, "money can't be moved to the same account");
  const move = await books("transfers", "POST", { fromId: acct("gateway"), toId: acct("bank"), amount: 1000, fee: 23.6, date: istToday, reference: "UTR-E2E" });
  ok(move.status === 201 && gw0 - (await accountBalance(acct("gateway"))) === 100000 && (await accountBalance(acct("bank"))) - bank0 === 97640 && (await accountBalance(acct("bank_fees"))) - fees0 === 2360, "a gateway payout reaches the bank less its fee");
  const jl = (debit: number, credit: number) => ({ date: istToday, notes: "E2E opening balance", lines: [{ accountId: acct("bank"), debit, credit: 0 }, { accountId: chart.find((a) => a.type === "EQUITY")!.id, debit: 0, credit }] });
  ok((await books("journals", "POST", jl(500, 400))).status === 400, "a journal that doesn't balance is refused");
  const jr = await books("journals", "POST", jl(500, 500));
  ok(jr.status === 201, "a balanced journal is saved");
  const bankTx = (await books(`banking?account=${acct("bank")}`)).d.transactions as { closing: number; rows: { balance: number }[] };
  ok(bankTx.rows.at(-1)!.balance === bankTx.closing && bankTx.closing === (await accountBalance(acct("bank"))), "the bank statement's running balance ends at the account balance");
  ok((await books(`chart/${acct("cash")}`, "DELETE")).status >= 400 && (await books(`chart/${costs[0].id}`, "DELETE")).status >= 400, "accounts in use, or used by the software, can't be deleted");
  await balanced("after transfers and journals");

  // Reports agree with each other.
  const names = ["profit-loss", "cash-flow", "receivables-aging", "sales-by-customer", "sales-by-item", "payables-aging", "expenses-by-category", "expenses-by-vendor", "gst-summary", "general-ledger", "journal-report"];
  const reps = await Promise.all(names.map((n) => books(`reports/${n}?from=2000-01-01&to=${istToday}`)));
  ok(reps.every((r) => r.status === 200 && r.d.rows.length > 0), "every report opens");
  ok((await books("reports/nope")).status === 404, "an unknown report → 404");
  const ov = (await books("overview")).d as { banks: { balance: number }[]; cash: { closing: number }; receivables: { total: number }; payables: { total: number } };
  const aging = reps[2].d.rows.find((r: { kind: string }) => r.kind === "total").cells;
  ok(Object.values(aging).includes(ov.receivables.total) && ov.cash.closing === ov.banks.reduce((n, b) => n + b.balance, 0), "the dashboard, aging report and bank balances agree");

  // GST and locked periods.
  const gstBody = { gstRegistered: true, gstin: "32ABCDE1234F1Z5", legalName: "E2E Foods", gstRate: 5, gstFrom: istToday, claimInputTax: false, lockDate: null as string | null };
  ok((await books("settings", "PUT", { ...gstBody, gstin: "WRONG" })).status === 400, "a wrong GSTIN is refused");
  ok((await books("settings", "PUT", gstBody)).status === 200, "GST is switched on from today");
  const invHtml = await (await admin.fetch(`/orders/${c2.id}/invoice`)).text();
  const c2Tax = Math.round((c2.total * 100 * 5) / 105);
  ok(invHtml.includes("32ABCDE1234F1Z5") && invHtml.includes((Math.floor(c2Tax / 2) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })), "the customer's invoice shows the GSTIN and the CGST inside the price");
  ok((await accountBalance(acct("output_gst"))) > 0, "GST collected is owed to the government, not income");
  await balanced("with GST on");
  ok((await books("settings", "PUT", { ...gstBody, gstRegistered: false, lockDate: istToday })).status === 200, "the period is locked");
  const locked = await Promise.all([receive({ orderIds: [c3.id] }), books("expenses", "POST", expense), books(`bills/${billId}`, "DELETE"), books(`journals/${jr.d.journal?.id}`, "DELETE")]);
  ok(locked.every((r) => r.status >= 400 && r.status < 500), `nothing in a locked period can be added or removed (${locked.map((r) => r.status).join(" ")})`);
  const delOrder = async (id: string, body: object = {}, who: Client = admin) => {
    const r = await who.fetch(`/api/orders/${id}`, { method: "DELETE", body: JSON.stringify(body) });
    return { status: r.status, d: await r.json().catch(() => ({})) };
  };
  ok((await delOrder(c3.id)).status === 409, "…nor can an order in it be deleted");
  ok((await admin.fetch(`/api/orders/${c3.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "CANCELLED" }) })).status >= 400, "…or cancelled");
  await books("settings", "PUT", { ...gstBody, gstRegistered: false, lockDate: null });

  section("Deleting an order");
  for (const [who, name] of [[kitchen, "kitchen staff"], [customer, "the customer"], [new Client(), "a visitor"]] as const) ok((await delOrder(c3.id, {}, who)).status === 403, `${name} can't delete an order → 403`);
  const paidOnline = (await (await customer.fetch(`/api/orders/${dbOrderId}`)).json()).order;
  const refuse = await delOrder(dbOrderId);
  ok(paidOnline.paymentStatus === "PAID" && refuse.status === 409 && /refund/i.test(refuse.d.error), "an order paid online must be refunded before it can be deleted");
  const stockNow = async () => ((await (await admin.fetch("/api/menu?all=1")).json()).items as { id: string; stock: number }[]).find((m) => m.id === testItem.id)!.stock;
  const s0 = await stockNow();
  const recv0 = await accountBalance(acct("receivable"));
  const gone = await delOrder(c3.id, { reason: "Test order", restock: true });
  ok(gone.status === 200 && (await stockNow()) === s0 + 1, "an admin deletes an order and its dish returns to stock");
  ok((await customer.fetch(`/api/orders/${c3.id}`)).status === 404 && !((await (await customer.fetch("/api/orders")).json()).orders as { id: string }[]).some((o) => o.id === c3.id), "it is gone for staff and customer");
  ok(recv0 - (await accountBalance(acct("receivable"))) === c3.total * 100, "…and out of the books");
  ok((await delOrder(c3.id)).status === 404, "deleting it again → 404");
  const delAudit = await (await admin.fetch("/api/admin/audit?action=order.deleted&limit=1")).json();
  ok(JSON.stringify(delAudit).includes("Test order") && JSON.stringify(delAudit).includes(c3.invoiceNo), "who deleted it, why, and the full order stay in the audit log");
  const s1 = await stockNow();
  ok((await delOrder(c2.id)).status === 200 && (await stockNow()) === s1, "without the restock choice, stock stays as it was");
  const nextInv = await newCod();
  ok(!!nextInv?.invoiceNo && ![c1, c2, c3].some((o) => o.invoiceNo === nextInv.invoiceNo), "a deleted order's invoice number is never used again");
  // A coupon used on a deleted order can be used again.
  const usedOf = async () => ((await (await admin.fetch("/api/coupons")).json()).coupons as { code: string; usedCount: number }[]).find((c) => c.code === couponCode)?.usedCount ?? 0;
  const used0 = await usedOf();
  const withCoupon = (await (await customer.fetch("/api/orders", { method: "POST", body: JSON.stringify({ items: orderItems, name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, couponCode, paymentMethod: "cod" }) })).json()).order as { id: string; couponDiscount: number };
  const used1 = await usedOf();
  ok(withCoupon?.couponDiscount > 0 && used1 === used0 + 1 && (await delOrder(withCoupon.id)).status === 200 && (await usedOf()) === used0, "a deleted order gives its coupon use back");
  // Razorpay taking the money for an order that was deleted meanwhile.
  const rzGone = await (await customer.fetch("/api/orders", { method: "POST", body: JSON.stringify({ items: [{ id: testItem.id, qty: 1 }], name: "E2E", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod: "online" }) })).json();
  ok(rzGone.gateway === "razorpay" && (await delOrder(rzGone.order.id)).status === 200, "an unpaid online order can be deleted");
  const goneEvent = JSON.stringify({ entity: "event", event: "order.paid", payload: { payment: { entity: { id: "pay_e2e_gone", amount: rzGone.order.total * 100, status: "captured", order_id: rzGone.razorpay.orderId } }, order: { entity: { id: rzGone.razorpay.orderId, amount: rzGone.order.total * 100, status: "paid", notes: { orderId: rzGone.order.id } } } } });
  const goneHook = async () => (await new Client().fetch("/api/webhooks/razorpay", { method: "POST", body: goneEvent, headers: { "x-razorpay-signature": crypto.createHmac("sha256", RZP_WEBHOOK_SECRET).update(goneEvent).digest("hex") } })).status;
  ok((await goneHook()) === 200 && (await goneHook()) === 200, "a payment arriving after that is accepted quietly");
  const lateAudit = await (await admin.fetch("/api/admin/audit?action=order.payment_after_delete&limit=5")).json();
  ok(lateAudit.total === 1, "…and reported once in the audit log so it can be refunded");
  await balanced("after deleting orders");

  // ---------- Audit trail ----------
  section("Audit trail");
  const auditRes = await admin.fetch("/api/admin/audit?limit=100");
  const auditData = await auditRes.json();
  ok(auditRes.status === 200, "GET /api/admin/audit → 200 (admin)");
  ok(auditData.total > 0, `audit recorded ${auditData.total} events`);
  for (const a of ["order.created", "order.status_changed", "order.paid", "menu.created", "auth.staff_login", "auth.customer_login", "settings.updated", "notification.retried"]) {
    const hit = await (await admin.fetch(`/api/admin/audit?action=${a}&limit=1`)).json();
    ok(hit.total > 0, `audit captured ${a}`);
  }
  const anonAudit = await new Client().fetch("/api/admin/audit");
  ok(anonAudit.status === 403, "audit viewer is admin-only → 403 for anon");

  // ---------- Test Mode ----------
  section("Test Mode: a separate copy that vanishes");
  {
    /** Like a browser: keeps every cookie. */
    class Browser extends Client {
      jar = new Map<string, string>();
      async fetch(pathname: string, opts: RequestInit = {}) {
        const headers = new Headers(opts.headers);
        headers.set("x-forwarded-for", this.from());
        headers.set("cookie", [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "));
        if (opts.body) headers.set("content-type", "application/json");
        const res = await fetch(BASE + pathname, { ...opts, headers, redirect: "manual" });
        for (const sc of res.headers.getSetCookie()) {
          const [k, v] = sc.split(";")[0].split("=");
          if (v) this.jar.set(k, v);
          else this.jar.delete(k);
        }
        return res;
      }
    }
    const live = new PrismaClient();
    const send = async (c: Client, url: string, method: string, body?: unknown) => {
      const r = await c.fetch(url, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, d: await r.json().catch(() => ({})) };
    };
    const schemas = async () => (await live.$queryRaw<{ n: string }[]>`SELECT nspname::text AS n FROM pg_namespace WHERE nspname LIKE 'ela\\_test\\_%'`).map((r) => r.n);
    /** A fingerprint of every real row (but not the audit log, which records the switch itself, or the counters behind the limits). */
    const fingerprint = async () => {
      const tables = await live.$queryRaw<{ t: string }[]>`SELECT tablename::text AS t FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('AuditLog', 'RateLimit', '_prisma_migrations') ORDER BY 1`;
      const out: string[] = [];
      for (const { t } of tables) out.push(t + ":" + (await live.$queryRawUnsafe<{ h: string | null }[]>(`SELECT md5(string_agg(x::text, '|' ORDER BY x::text)) AS h FROM "public"."${t}" x`))[0].h);
      return out;
    };
    const outside = () => [wa.calls.length, rzpOrders.size, cf.orders.size].join();

    for (const [who, name] of [[kitchen, "kitchen staff"], [customer, "a customer"], [new Client(), "a visitor"]] as const)
      ok((await send(who, "/api/test-mode", "POST", { action: "start" })).status === 403 && (await send(who, "/api/test-mode", "DELETE")).status === 403, `${name} can't use Test Mode → 403`);
    ok((await schemas()).length === 0, "and no copy was made");

    const b = new Browser();
    await b.fetch("/api/auth/staff/login", { method: "POST", body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }) });
    const liveCookie = b.jar.get("ela_session")!;
    await admin.fetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ codEnabled: true, codConfirmType: "NONE", codConfirmValue: 0 }) });
    await admin.fetch(`/api/menu/${testItem.id}`, { method: "PATCH", body: JSON.stringify({ stock: 50 }) });
    await sleep(1500);
    const [before, out0] = [await fingerprint(), outside()];

    const started = await Promise.all([send(b, "/api/test-mode", "POST", { action: "start" }), send(admin, "/api/test-mode", "GET")]);
    ok(started[0].status === 200 && (await schemas()).length === 1, "an administrator turns it on");
    const me = async () => (await send(b, "/api/auth/me", "GET")).d as { user: { role: string } | null; test: boolean; testEnded?: boolean };
    ok((await me()).test && (await me()).user?.role === "admin" && (await send(admin, "/api/auth/me", "GET")).d.test === false, "only in that browser");
    ok((await b.fetch("/admin")).status === 200, "the admin pages open in it");
    ok((await send(b, "/api/orders", "GET")).d.orders.length === 0 && (await send(b, "/api/admin/crm", "GET")).d.customers.length === 0, "it starts with no orders or customers");
    const menuNames = async (c: Client) => ((await send(c, "/api/menu", "GET")).d.items as { name: string }[]).map((m) => m.name).sort().join();
    ok((await menuNames(b)) === (await menuNames(new Client())), "with the same menu");

    const testOnly = new Browser();
    testOnly.jar.set("ela_session", b.jar.get("ela_session")!);
    ok((await send(testOnly, "/api/orders", "GET")).status === 401 && (await testOnly.fetch("/admin")).status === 307, "its login does not work on the real records");
    const mixed = new Browser();
    mixed.jar.set("ela_session", liveCookie).set("ela_test", b.jar.get("ela_test")!);
    ok((await send(mixed, "/api/orders", "GET")).status === 401, "nor a real login on the test copy");
    const forged = new Browser();
    forged.jar.set("ela_session", liveCookie).set("ela_test", b.jar.get("ela_test")!.slice(0, -3) + "abc");
    ok((await send(forged, "/api/auth/me", "GET")).d.test === false, "a changed test cookie is ignored");

    await send(b, "/api/menu", "POST", { name: "Practice Dish", description: "Only a test", price: 100, category: "Meals", stock: 5 });
    ok((await menuNames(b)).includes("Practice Dish") && !(await menuNames(new Client())).includes("Practice Dish"), "a dish added in it is not on the real menu");

    await send(b, "/api/test-mode", "POST", { action: "customer" });
    ok((await me()).user?.role === "customer", "the admin can order as a customer");
    const buy = (paymentMethod: string) => send(b, "/api/orders", "POST", { items: [{ id: testItem.id, qty: 2 }], name: "Pretend Person", phone: "+91" + phone, deliveryLocationId: locationId, ...sched, paymentMethod });
    const [cod, online] = [await buy("cod"), await buy("online")];
    ok(cod.status === 200 && cod.d.order?.invoiceNo === "TEST-00001", `a cash order works, marked TEST (${cod.d.order?.invoiceNo ?? cod.d.error})`);
    ok(online.d.paymentMethod === "test" && online.d.order?.paymentStatus === "PAID" && online.d.order?.invoiceNo === "TEST-00002", "an online order is paid at once, without a gateway");
    const otp = await send(b, "/api/auth/otp/request", "POST", { phone: "9812345670", mode: "signup" });
    ok(/^\d{6}$/.test(otp.d.testCode ?? "") && (await send(b, "/api/auth/otp/verify", "POST", { phone: "9812345670", code: otp.d.testCode, name: "New Tester" })).status === 200, "signing up shows the code instead of sending it");
    const codLive = await send(new Client(), "/api/auth/otp/request", "POST", { phone: "9812345671", mode: "signup" });
    ok(codLive.d.testCode === undefined, "a real sign up never shows it");
    await live.otpCode.deleteMany({ where: { phone: { endsWith: "9812345671" } } });
    const planId = (await live.subscriptionPlan.findFirst({ where: { active: true, kind: "DISCOUNT" } }))?.id;
    const sub = await send(b, "/api/subscriptions", "POST", { planId });
    ok(sub.status === 200 && sub.d.subscription?.status === "ACTIVE", `a membership starts without AutoPay (${sub.d.error ?? "ok"})`);

    await send(b, "/api/test-mode", "POST", { action: "admin" });
    const moved = await send(b, `/api/orders/${cod.d.order.id}/status`, "PATCH", { status: "PREPARING" });
    ok(moved.status === 200, `the order moves along in the kitchen (${moved.d.error ?? "ok"})`);
    await sleep(800);
    const tdb = new PrismaClient({ datasourceUrl: `${process.env.DATABASE_URL}?schema=${(await schemas())[0]}` });
    ok((await tdb.orderNotification.count()) > 0, "its updates are recorded in the copy");
    const refund = await send(b, `/api/admin/orders/${online.d.order.id}/refund`, "POST", { manual: false, note: "practice" });
    ok(refund.status === 200 && (await tdb.order.findUnique({ where: { id: online.d.order.id } }))?.paymentStatus === "REFUNDED", `a refund is pretend too (${refund.d.error ?? "ok"})`);
    ok((await send(b, `/api/orders/${online.d.order.id}`, "DELETE", { reason: "practice", restock: true })).status === 200, "a test order can be deleted");
    await send(b, "/api/admin/crm/activity", "POST", { phone: "9812345670", kind: "NOTE", body: "Practice note" });
    ok((await tdb.auditLog.count()) > 0, "its audit trail stays in the copy");
    await tdb.$disconnect();

    const [during, out1] = [await fingerprint(), outside()];
    ok(during.join() === before.join(), `no real record changed${during.join() === before.join() ? "" : ": " + during.filter((x, i) => x !== before[i]).map((x) => x.split(":")[0]).join(", ")}`);
    ok(out0.split(",").slice(1).join() === out1.split(",").slice(1).join() && !wa.calls.slice(Number(out0.split(",")[0])).some((c) => !c.body?.to?.endsWith("9812345671")), "no message was sent and no gateway was called");

    const b2 = new Browser();
    await b2.fetch("/api/auth/staff/login", { method: "POST", body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }) });
    const seen = (await send(b2, "/api/test-mode", "GET")).d;
    ok(seen.on === true && seen.here === false, "another browser stays on the real records and can see it is on");
    await send(b2, "/api/test-mode", "POST", { action: "start" });
    ok((await schemas()).length === 1 && (await send(b2, "/api/orders", "GET")).d.orders.length === 1, "opening it there joins the same copy");

    await send(b, "/api/test-mode", "POST", { action: "customer" });
    ok((await send(b, "/api/test-mode", "DELETE")).status === 200 && (await schemas()).length === 0, "turning it off deletes the whole copy");
    ok(!b.jar.has("ela_test") && (await me()).user?.role === "admin" && !(await me()).test, "and brings the admin back to the real records");
    ok((await send(b, "/api/orders", "GET")).d.orders.some((o: { invoiceNo: string | null }) => o.invoiceNo?.startsWith("ELA-")) && !(await menuNames(b)).includes("Practice Dish"), "with the real orders and menu");
    ok((await send(b2, "/api/menu", "POST", { name: "Late Dish", price: 10, category: "Meals" })).status >= 400, "a browser left behind can't write anything");
    const back = (await send(b2, "/api/auth/me", "GET")).d;
    ok(back.testEnded === true && !b2.jar.has("ela_test") && (await send(b2, "/api/auth/me", "GET")).d.user?.role === "admin", "and is brought back too");
    const after = await fingerprint();
    const changed = after.filter((x, i) => x !== before[i]).map((x) => x.split(":")[0]);
    ok(!changed.length, `every real record is exactly as it was${changed.length ? " EXCEPT " + changed.join(", ") : ""}`);
    ok((await live.auditLog.count({ where: { action: { in: ["testmode.on", "testmode.off"] } } })) === 2, "the real audit log records the switch");

    await send(b, "/api/test-mode", "POST", { action: "start" });
    ok((await send(b, "/api/orders", "GET")).d.orders.length === 0 && !(await menuNames(b)).includes("Practice Dish"), "turned on again, it starts fresh");
    await b.fetch("/api/auth/logout", { method: "POST" });
    ok(b.jar.size === 0, "logging out leaves Test Mode");
    ok((await send(admin, "/api/test-mode", "DELETE")).status === 200 && (await schemas()).length === 0, "and an admin elsewhere can delete the test records");
    await live.$disconnect();
  }

  // ---------- Dashboard and admin app ----------
  section("Dashboard and admin app");
  {
    const pc = new PrismaClient();
    type Dash = { buckets: { key: string }[]; kpis: { sales: { now: number }; orders: { now: number }; income: number; expense: number; profit: number }; attention: { active: number; owed: number }; sales: number[]; orders: number[]; money: { income: number[]; expense: number[] } | null; whatsapp: { received: number[]; sent: number[] }; hours: { value: number }[]; status: { label: string; value: number }[]; methods: { value: number }[]; sources: { value: number }[]; areas: { value: number }[]; buyers: { value: number }[]; costs: { value: number }[] };
    const get = async (range: string, c: Client = admin) => {
      const r = await c.fetch(`/api/admin/dashboard?range=${range}`);
      return { status: r.status, d: (await r.json()) as Dash };
    };
    for (const [who, name] of [[kitchen, "kitchen staff"], [customer, "a customer"], [new Client(), "a visitor"]] as const) ok((await get("30d", who)).status === 403, `${name} can't read the dashboard → 403`);
    const add = (xs: number[]) => xs.reduce((n, x) => n + x, 0);
    const vals = (xs: { value: number }[]) => add(xs.map((x) => x.value));
    const all = Object.fromEntries(await Promise.all(["today", "7d", "30d", "90d", "12m"].map(async (r) => [r, (await get(r)).d]))) as Record<string, Dash>;
    ok(Object.entries({ today: 24, "7d": 7, "30d": 30, "90d": 13, "12m": 12 }).every(([r, n]) => all[r].buckets.length === n), "each period has the right number of columns");
    ok(Object.values(all).every((d) => [vals(d.methods), vals(d.sources), add(d.sales)].every((n) => n === d.kpis.sales.now) && [vals(d.areas), vals(d.hours), add(d.orders)].every((n) => n === d.kpis.orders.now)), "every chart adds up to the totals above it");
    ok(Object.values(all).every((d) => d.kpis.profit === d.kpis.income - d.kpis.expense), "profit is income less expenses");
    const midnight = new Date(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10) + "T00:00:00+05:30");
    const real = (await pc.order.findMany({ where: { source: { not: "subscription" }, status: { notIn: ["CANCELLED", "PENDING"] }, paymentStatus: { not: "REFUNDED" } } })).filter((o) => (o.placedAt ?? o.createdAt) >= midnight);
    ok(real.length > 0 && all.today.kpis.orders.now === real.length && all.today.kpis.sales.now === add(real.map((o) => o.total)), `today's sales match the orders (${all.today.kpis.orders.now} of ${real.length})`);
    ok(add(all.today.whatsapp.received) + add(all.today.whatsapp.sent) === (await pc.waMessage.count({ where: { createdAt: { gte: midnight } } })), "so do WhatsApp messages");
    const ov = (await (await admin.fetch("/api/admin/accounting/overview")).json()) as { month: { income: number; expense: number }; receivables: { total: number } };
    const last = all["12m"].money!;
    ok(last.income[11] === Math.round(ov.month.income / 100) && last.expense[11] === Math.round(ov.month.expense / 100) && all["12m"].attention.owed === Math.round(ov.receivables.total / 100), "income, expenses and money owed match Accounting");
    ok((await get("nonsense")).d.buckets.length === 30, "an unknown period shows 30 days");
    await pc.$disconnect();

    const text = async (path: string, c: Client = new Client()) => (await c.fetch(path)).text();
    ok((await text("/admin", admin)).includes("/admin.webmanifest") && (await (await admin.fetch("/admin/orders")).status) === 200, "the dashboard is the first page and orders have their own");
    ok((await new Client().fetch("/admin/orders")).status === 307, "the orders page needs a login");
    const m = JSON.parse(await text("/admin.webmanifest")) as { id: string; start_url: string; display: string; icons: { src: string }[] };
    ok(m.id === "/admin" && m.start_url === "/admin" && m.display === "standalone" && (await Promise.all(m.icons.map((i) => new Client().fetch(i.src)))).every((r) => r.status === 200), "the admin app has its own name, start page and icons");
    ok((await text("/staff/app")).includes("Ela Admin App") && (await text("/")).includes('href="/staff/app"'), "it can be downloaded from the website");
    ok(!(await text("/")).includes("/admin.webmanifest"), "and the customer website stays its own app");
  }

  // ---------- Clear records ----------
  section("Clear Records before going live");
  {
    const clear = async (b: Record<string, unknown>, c: Client = admin) => {
      const r = await c.fetch("/api/admin/records", { method: "POST", body: JSON.stringify(b) });
      return { status: r.status, d: (await r.json()) as { removed: Record<string, number>; kept: string[]; more: boolean; error?: string } };
    };
    const info = async () => (await (await admin.fetch("/api/admin/records")).json()) as { asOf: string; counts: Record<string, number>; paid: { id: string }[] };
    const all = ["orders", "customers", "chats", "complaints", "campaigns", "accounting"];
    const i0 = await info();
    for (const [who, name] of [[kitchen, "kitchen staff"], [customer, "a customer"], [new Client(), "a visitor"]] as const)
      ok((await clear({ groups: all, confirm: "DELETE", asOf: i0.asOf }, who)).status === 403 && (await who.fetch("/api/admin/records")).status === 403, `${name} can't clear records → 403`);
    ok((await clear({ groups: all, confirm: "delete", asOf: i0.asOf })).status === 400 && (await clear({ groups: [], confirm: "DELETE", asOf: i0.asOf })).status === 400 && (await info()).counts.orders === i0.counts.orders, "nothing is deleted without choosing and typing DELETE");
    const pc = new PrismaClient();
    await pc.accountingSetting.update({ where: { id: 1 }, data: { lockDate: null } });
    const keep = async () => JSON.stringify(await Promise.all([pc.menuItem.count(), pc.staffUser.count(), pc.coupon.count(), pc.waOptOut.count(), pc.aiTraining.count(), pc.deliveryLocation.count(), pc.waTemplate.count(), pc.vendor.count(), pc.account.count()]));
    const [k0, audit0] = [await keep(), await pc.auditLog.count()];
    await sleep(20);
    const later = await newCod();
    const r1 = await clear({ groups: ["orders"], confirm: "DELETE", asOf: i0.asOf });
    ok(r1.status === 200 && !r1.d.more && r1.d.removed.orders > 0 && i0.paid.length > 0 && r1.d.kept.length >= i0.paid.length, `orders are deleted; ${i0.paid.length} paid online are kept and listed`);
    ok(!!(await pc.order.findUnique({ where: { id: later.id } })), "an order that arrived after the admin looked is safe");
    const r2 = await clear({ groups: all, confirm: "DELETE", asOf: i0.asOf, paidHandled: true });
    const left = await info();
    ok(r2.status === 200 && left.counts.orders === 1 + r2.d.kept.filter((k) => /^(ELA|INV|#)/.test(k)).length, "with the money dealt with, those go too");
    ok(left.counts.complaints === 0 && left.counts.chats === 0 && left.counts.accounting === 0, "complaints, chats and accounting entries are cleared");
    const owner = await pc.order.findUnique({ where: { id: later.id }, select: { customerId: true } });
    ok(!!owner?.customerId && r2.d.kept.some((k) => /still has orders|running membership/.test(k)) && !!(await pc.customer.findUnique({ where: { id: owner.customerId } })), "a customer with an order left is kept");
    ok((await keep()) === k0, "menu, staff, coupons, STOP list, AI training, areas, templates and accounts are untouched");
    ok((await pc.auditLog.count()) > audit0 && (await pc.auditLog.count({ where: { action: "records.cleared" } })) === 2, "the audit log stays and records it");
    await pc.$disconnect();
  }

  // ---------- cleanup ----------
  section("Cleanup");
  const del = await admin.fetch(`/api/menu/${testItem.id}`, { method: "DELETE" });
  ok(del.status === 200, "test menu item deleted");

  waServer.close();
  clearInterval(forget);
  await limits.$disconnect();

  // ---------- summary ----------
  console.log(`\n${"=".repeat(48)}`);
  console.log(`RESULT: ${passed} passed, ${failed} failed`);
  if (failed) {
    console.log("Failures:");
    for (const f of fails) console.log("  - " + f);
    process.exit(1);
  } else {
    console.log("✅ All end-to-end checks passed.");
  }
}

main().catch((e) => {
  console.error("E2E crashed:", e);
  process.exit(1);
});
