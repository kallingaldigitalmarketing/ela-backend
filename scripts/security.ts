/**
 * Break-in test: attacks a running copy of the app the way an outsider, a
 * customer or a kitchen account might, and checks that every attempt fails.
 * It creates and changes records, so it only ever runs against this computer,
 * on a throwaway database that has been migrated and seeded.
 * Run:  npm run test:security   (see README → Security)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { SignJWT } from "jose";

const BASE = process.env.E2E_BASE || "http://localhost:3000";
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(BASE) || !/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("The break-in test only runs against an app and a database on this computer.");
}
const env = (k: string) => process.env[k] ?? fs.readFileSync(".env", "utf8").match(new RegExp(`^${k}="?([^"\\n]*)"?`, "m"))?.[1] ?? "";
const db = new PrismaClient();
const OTP_FILE = process.env.OTP_LOG_FILE!;

let passed = 0;
const fails: string[] = [];
function ok(cond: boolean, msg: string) {
  if (cond) passed++;
  else fails.push(msg);
  console.log(`  ${cond ? "✓" : "✗"} ${msg}`);
}
const section = (t: string) => console.log(`\n▸ ${t}`);
let nextIp = 1;
const newIp = () => `10.9.${nextIp >> 8}.${nextIp++ & 255}`;

type Res = { status: number; text: string; d: any; headers: Headers }; // eslint-disable-line @typescript-eslint/no-explicit-any
class Visitor {
  cookie = "";
  ip = newIp();
  async send(url: string, method = "GET", body?: unknown, headers: Record<string, string> = {}): Promise<Res> {
    const raw = body instanceof FormData || typeof body === "string";
    const res = await fetch(BASE + url, {
      method,
      redirect: "manual",
      headers: { "x-forwarded-for": this.ip, ...(this.cookie ? { cookie: this.cookie } : {}), ...(body !== undefined && !raw ? { "content-type": "application/json" } : {}), ...headers },
      body: body === undefined ? undefined : raw ? (body as string) : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) if (c.startsWith("ela_session=")) this.cookie = c.split(";")[0];
    const text = await res.text();
    let d: unknown = null;
    try {
      d = JSON.parse(text);
    } catch {}
    return { status: res.status, text, d, headers: res.headers };
  }
}
async function staff(username: string, password: string) {
  const v = new Visitor();
  const r = await v.send("/api/auth/staff/login", "POST", { username, password });
  if (r.status !== 200) throw new Error(`login failed: ${r.status} ${r.text}`);
  return v;
}
async function codeFor(phone: string) {
  for (let i = 0; i < 20; i++) {
    const m = [...(fs.existsSync(OTP_FILE) ? fs.readFileSync(OTP_FILE, "utf8") : "").matchAll(new RegExp(`^91${phone} (\\d{6})$`, "gm"))].at(-1);
    if (m) return m[1];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("no code");
}
async function customer(phone: string, name: string) {
  const v = new Visitor();
  await v.send("/api/auth/otp/request", "POST", { phone, mode: "signup" });
  const r = await v.send("/api/auth/otp/verify", "POST", { phone, code: await codeFor(phone), name });
  if (r.status !== 200) throw new Error(`sign-up failed: ${r.status} ${r.text}`);
  return Object.assign(v, { id: r.d.user.sub as string });
}
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(dir, f.name)) : [path.join(dir, f.name)]));

async function main() {
  const USER = env("ADMIN_USERNAME") || "admin";
  const PASS = env("ADMIN_PASSWORD");
  const admin = await staff(USER, PASS);
  const phoneA = `98${String(Date.now()).slice(-8)}`;
  const phoneB = `97${String(Date.now()).slice(-8)}`;
  const a = await customer(phoneA, "Victim A");
  const b = await customer(phoneB, "Attacker B");
  const cookPass = "Copper-Pan-4821";
  const mkCook = async (u: string) => (await admin.send("/api/staff", "POST", { username: u, password: cookPass, name: "Cook" })).d.staff.id as string;
  const cookName = `cook${Date.now()}`;
  const cookId = await mkCook(cookName);
  const cook = await staff(cookName, cookPass);

  section("Every API route, as a stranger, a customer and a cook");
  const root = path.join("src", "app", "api");
  const routes = files(root)
    .filter((f) => f.endsWith("route.ts"))
    .map((f) => ({ url: "/api/" + path.relative(root, path.dirname(f)).replace(/\\/g, "/").replace(/\[\w+\]/g, "x1"), methods: [...fs.readFileSync(f, "utf8").matchAll(/export (?:async function|const) (GET|POST|PATCH|PUT|DELETE)\b/g)].map((m) => m[1]) }));
  ok(routes.length > 100, `${routes.length} routes found`);
  const publicRoute = /^\/api\/(menu|site|settings|plans|locations|slots|reviews|reviews\/submit|delivery\/availability|auth\/.*|media\/x1|pay\/.*|webhooks\/.*|subscriptions\/cashfree\/return|orders\/x1)$/;
  for (const [who, v, allowed] of [
    ["stranger", new Visitor(), publicRoute],
    ["customer", b, new RegExp(`${publicRoute.source}|^/api/(orders|tickets|tickets/x1|subscriptions|subscriptions/.*|coupons/validate|uploads|payments/.*)$`)],
    ["cook", cook, new RegExp(`${publicRoute.source}|^/api/(orders|orders/.*|tickets|tickets/x1|uploads|subscriptions|subscriptions/x1/cancel|admin/settings|admin/notifications|admin/notifications/x1/retry|admin/orders/x1/payment|staff)$`)],
  ] as const) {
    const through: string[] = [];
    for (const r of routes) {
      if (allowed.test(r.url) || r.url === "/api/auth/logout") continue;
      for (const m of r.methods) {
        const x = await v.send(r.url, m, m === "GET" ? undefined : {});
        if (![401, 403].includes(x.status)) through.push(`${m} ${r.url} ${x.status}`);
      }
    }
    ok(!through.length, `${who}: refused by every private route${through.length ? " EXCEPT " + through.join(", ") : ""}`);
  }
  for (const [who, v] of [["stranger", new Visitor()], ["customer", b], ["cook", cook]] as const) {
    const changes = ["menu:POST", "menu/x1:PATCH", "menu/x1:DELETE", "settings:PATCH", "plans:POST", "plans/x1:PATCH", "locations:POST", "slots:POST", "reviews:POST", "staff:POST", "staff/x1:PATCH", "staff/x1:DELETE", "admin/settings:PATCH", "orders/x1:DELETE"];
    const got = await Promise.all(changes.map(async (c) => `${c} ${(await v.send("/api/" + c.split(":")[0], c.split(":")[1], {})).status}`));
    const bad = got.filter((g) => !/ (401|403)$/.test(g));
    ok(!bad.length, `${who}: can't change the menu, plans, settings or staff${bad.length ? " EXCEPT " + bad.join(", ") : ""}`);
  }
  for (const p of ["/admin", "/admin/orders", "/admin/reports/orders", "/admin/crm/919999999999", "/kitchen"]) {
    const r = await b.send(p);
    ok(r.status >= 300 && r.status < 400 && /\/staff\/login/.test(r.headers.get("location") ?? ""), `customer opening ${p} is sent to the staff login`);
  }
  ok((await cook.send("/admin")).status === 307, "cook opening /admin is sent away");

  section("Forged and stolen sessions");
  const adminRow = await db.staffUser.findFirstOrThrow({ where: { username: USER } });
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: adminRow.id, role: "admin", username: USER, ver: adminRow.sessionVersion, iat: now, exp: now + 9999 };
  const forged = async (token: string) => {
    const v = new Visitor();
    v.cookie = `ela_session=${token}`;
    return (await v.send("/api/admin/audit")).status;
  };
  const signed = (key: string, c: object = claims) => new SignJWT(c as Record<string, unknown>).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(key));
  ok((await forged(`${b64({ alg: "none", typ: "JWT" })}.${b64(claims)}.`)) === 403, "an unsigned token (alg none) is refused");
  ok((await forged(await signed("change-me-to-a-long-random-string"))) === 403, "a token signed with the example secret is refused");
  const mine = b.cookie.split("=")[1].split(".");
  ok((await forged([mine[0], b64(claims), mine[2]].join("."))) === 403, "a customer's token edited to say admin is refused");
  const key = env("JWT_SECRET");
  ok((await forged(await signed(key))) === 200, "(control: a properly signed token does work)");
  ok((await forged(await signed(key, { ...claims, exp: now - 5 }))) === 403, "an expired session is refused");
  ok((await forged(await signed(key, { ...claims, iat: now - 8 * 86400 }))) === 403, "a staff session older than a week is refused");
  ok((await forged(await signed(key, { ...claims, sub: a.id }))) === 403, "a customer id with an admin role is refused");
  ok((await forged(await signed(key, { ...claims, sub: cookId }))) === 403, "a cook's id with an admin role is refused");
  const tm = new Visitor();
  tm.cookie = `ela_test=${b64({ run: "abcdefgh12", admin: adminRow.id, exp: Date.now() + 1e6 })}.AAAA`;
  ok((await tm.send("/api/test-mode")).status === 403 && (await tm.send("/api/test-mode", "DELETE")).status === 403, "a forged Test Mode cookie is refused");

  const thief = new Visitor();
  const second = await staff(USER, PASS);
  thief.cookie = second.cookie;
  ok((await thief.send("/api/admin/audit")).status === 200, "(control: a copied cookie works while signed in)");
  await second.send("/api/auth/logout", "POST");
  ok((await thief.send("/api/admin/audit")).status === 403, "after signing out, the copied cookie is dead");
  const cook2Name = `cook2${Date.now()}`;
  const cook2Id = await mkCook(cook2Name);
  const cook2 = await staff(cook2Name, cookPass);
  ok((await cook2.send("/api/orders")).status === 200, "(control: the second cook can see orders)");
  ok((await cook2.send(`/api/staff/${cookId}`, "PATCH", { password: "Another-Pan-99" })).status === 403, "a cook can't set another cook's password");
  await admin.send(`/api/staff/${cook2Id}`, "PATCH", { password: "Brass-Kettle-77" });
  ok((await cook2.send("/api/orders")).status === 401, "a new password signs the old session out");
  const cook3 = await staff(cook2Name, "Brass-Kettle-77");
  ok((await cook3.send("/api/auth/staff/password", "POST", { current: "wrong", password: "Silver-Spoon-12" })).status === 400, "changing a password needs the current one");
  ok((await cook3.send("/api/auth/staff/password", "POST", { current: "Brass-Kettle-77", password: "Silver-Spoon-12" })).status === 200 && (await cook3.send("/api/orders")).status === 200, "a changed password keeps this device signed in");
  await admin.send(`/api/staff/${cook2Id}`, "DELETE");
  ok((await cook3.send("/api/orders")).status === 401, "removing a staff account ends its session at once");
  ok((await admin.send(`/api/staff/${adminRow.id}`, "PATCH", { password: "Brass-Kettle-77" })).status === 400, "an admin password can't be reset without the current one");
  for (const weak of ["short", "password123", "Admin@123456", "aaaaaaaaaaaa"]) ok((await admin.send("/api/staff", "POST", { username: `w${Date.now()}`, password: weak })).status === 400, `weak password "${weak}" refused`);
  const hash = (await db.staffUser.findUniqueOrThrow({ where: { id: cookId } })).passwordHash;
  ok(/^\$2[aby]\$12\$/.test(hash) && !JSON.stringify((await admin.send("/api/staff")).d).includes("$2"), "passwords are stored as bcrypt (cost 12) and hashes never leave the server");

  section("Guessing passwords");
  const burst = async (user: string, n: number, ip?: () => string) =>
    Promise.all(
      Array.from({ length: n }, async (_, i) => {
        const v = new Visitor();
        v.ip = ip ? ip() : "10.8.0.1";
        return (await v.send("/api/auth/staff/login", "POST", { username: user, password: `guess-${i}` })).status;
      }),
    );
  const same = await burst(cookName, 25);
  ok(same.filter((s) => s === 401).length === 5 && same.filter((s) => s === 429).length === 20, `25 guesses at once from one place: 5 checked, 20 blocked (${same.filter((s) => s === 401).length}/${same.filter((s) => s === 429).length})`);
  const v8 = new Visitor();
  v8.ip = "10.8.0.1";
  const blocked = await v8.send("/api/auth/staff/login", "POST", { username: cookName, password: cookPass });
  ok(blocked.status === 429 && Number(blocked.headers.get("retry-after")) > 0, "while blocked, even the right password isn't checked there");
  ok((await staff(cookName, cookPass)) instanceof Visitor, "the real owner can still sign in from elsewhere");
  const spread = await burst(cookName, 60, newIp);
  ok(spread.filter((s) => s === 401).length === 40, `60 guesses from 60 places: only 40 checked (${spread.filter((s) => s === 401).length})`);
  const alerts = await db.auditLog.findMany({ where: { action: "security.login_blocked" } });
  ok(alerts.length >= 2 && alerts.length <= 4, `the attack raised an alert, without flooding (${alerts.length})`);
  ok((await admin.send("/api/admin/security")).d.alerts.length > 0, "the dashboard shows the alert");
  ok((await db.auditLog.count({ where: { action: "auth.staff_login_failed" } })) >= 45, "every failed sign-in is on the audit trail");
  // The live site is behind Cloudflare: its address is shared by everyone, the visitor's is in a header.
  const via = (from: string, visitor: string) => new Visitor().send("/api/auth/staff/login", "POST", { username: `cf-${from}`, password: "x" }, { "x-real-ip": from, "cf-connecting-ip": visitor });
  const shared = await Promise.all(Array.from({ length: 12 }, (_, i) => via("172.68.10.20", `203.0.113.${i}`)));
  ok(shared.every((r) => r.status === 401), "12 visitors through Cloudflare don't use up each other's tries");
  const oneCf = await Promise.all(Array.from({ length: 12 }, () => via("172.68.10.21", "203.0.113.200")));
  ok(oneCf.filter((r) => r.status === 429).length === 7, "one visitor through Cloudflare is still stopped after 5");
  const spoof = await Promise.all(Array.from({ length: 12 }, (_, i) => via("198.51.100.7", `203.0.113.${i}`)));
  ok(spoof.filter((r) => r.status === 429).length === 7, "going around Cloudflare with made-up addresses doesn't help");
  const v6 = await Promise.all(Array.from({ length: 12 }, (_, i) => via("172.68.10.22", `2001:db8:1:2::${i + 1}`)));
  ok(v6.filter((r) => r.status === 429).length === 7, "switching between IPv6 addresses of one connection doesn't help");
  const strange = new Visitor();
  await strange.send("/api/auth/staff/login", "POST", { username: USER, password: PASS }, { "user-agent": "StrangePhone/9.1 (Unknown)" });
  ok((await db.auditLog.count({ where: { action: "security.new_device" } })) === 1, "an admin sign-in from a new kind of device raises an alert");
  const time = async (u: string) => {
    const v = new Visitor();
    const t = performance.now();
    await v.send("/api/auth/staff/login", "POST", { username: u, password: "not-the-password" });
    return performance.now() - t;
  };
  const med = (x: number[]) => [...x].sort((p, q) => p - q)[x.length >> 1];
  const real: number[] = [];
  const fake: number[] = [];
  for (let i = 0; i < 7; i++) {
    real.push(await time(USER));
    fake.push(await time(`nobody${i}`));
  }
  ok(med(fake) / med(real) > 0.6 && med(fake) / med(real) < 1.6, `the time taken doesn't reveal usernames (${med(real).toFixed(0)} ms real, ${med(fake).toFixed(0)} ms unknown)`);
  for (const inj of [{ username: { contains: "a" }, password: { not: "" } }, { username: ["admin"], password: "x" }, { username: "' OR 1=1 --", password: "x" }, null, "x"]) {
    const r = await new Visitor().send("/api/auth/staff/login", "POST", inj);
    ok(r.status === 400 || r.status === 401, `login with ${JSON.stringify(inj)?.slice(0, 40)} → ${r.status}`);
  }

  section("Guessing WhatsApp codes");
  const phoneC = `96${String(Date.now()).slice(-8)}`;
  const c = new Visitor();
  await c.send("/api/auth/otp/request", "POST", { phone: phoneC, mode: "signup" });
  const right = await codeFor(phoneC);
  const guesses = await Promise.all(Array.from({ length: 40 }, (_, i) => new Visitor().send("/api/auth/otp/verify", "POST", { phone: phoneC, code: String((Number(right) + 1 + i) % 1_000_000).padStart(6, "0") })));
  ok(guesses.filter((g) => g.d?.error === "Incorrect code").length <= 5, `40 guesses at once: only ${guesses.filter((g) => g.d?.error === "Incorrect code").length} were checked`);
  ok((await c.send("/api/auth/otp/verify", "POST", { phone: phoneC, code: right })).status === 429, "after that the code is dead, even the right one");
  ok((await db.auditLog.count({ where: { action: "security.code_guessing" } })) >= 1, "code guessing raises an alert");
  ok((await new Visitor().send("/api/auth/otp/request", "POST", { phone: phoneC, mode: "signup" })).status === 429, "a second code straight away is refused");
  const row = await db.otpCode.findFirstOrThrow({ where: { phone: "91" + phoneC } });
  ok(!JSON.stringify(row).includes(right), "codes are stored only as a keyed hash");
  const flood = new Visitor();
  const many = await Promise.all(Array.from({ length: 50 }, (_, i) => flood.send("/api/auth/otp/request", "POST", { phone: `95${String(10_000_000 + i)}`, mode: "login" })));
  ok(many.filter((m) => m.status === 429).length === 10, "one place can't check endless numbers");
  const phoneD = `94${String(Date.now()).slice(-8)}`;
  await new Visitor().send("/api/auth/otp/request", "POST", { phone: phoneD, mode: "signup" });
  const once = await codeFor(phoneD);
  const twice = await Promise.all([1, 2, 3, 4].map(() => new Visitor().send("/api/auth/otp/verify", "POST", { phone: phoneD, code: once })));
  ok(twice.filter((t) => t.status === 200).length === 1, "one code signs in once, even when sent 4 times at once");

  section("Other websites (CSRF and CORS)");
  const evil = { origin: "https://evil.example" };
  for (const [what, h] of [["another site", evil], ["a sandboxed page", { origin: "null" }], ["a look-alike", { origin: `${BASE}.evil.example` }], ["a cross-site form without Origin", { "sec-fetch-site": "cross-site" }]] as const) {
    ok((await admin.send("/api/settings", "PATCH", { acceptingOrders: false }, h as Record<string, string>)).status === 403, `a change sent from ${what} is refused`);
  }
  ok((await admin.send("/api/settings", "PATCH", JSON.stringify({ acceptingOrders: false }), { ...evil, "content-type": "text/plain" })).status === 403, "a plain-text form trick is refused");
  ok((await db.storeSetting.findUniqueOrThrow({ where: { id: 1 } })).acceptingOrders, "nothing was changed by those");
  ok((await admin.send("/api/settings", "PATCH", { acceptingOrders: true }, { origin: BASE })).status === 200, "(control: our own pages can)");
  for (const u of ["/api/menu", "/api/auth/me"]) {
    const r = await admin.send(u, "GET", undefined, evil);
    const pre = await admin.send(u, "OPTIONS", undefined, { ...evil, "access-control-request-method": "POST" });
    ok(!r.headers.get("access-control-allow-origin") && !pre.headers.get("access-control-allow-origin"), `${u}: other sites get no permission to read it`);
  }
  ok((await admin.send("/api/cron/meal-plans")).status === 401, "a link can't make an admin run the daily job");
  ok((await new Visitor().send("/api/cron/meal-plans", "GET", undefined, { authorization: "Bearer undefined" })).status === 401, "the daily job needs its secret");

  section("Other people's data");
  const loc = (await a.send("/api/locations")).d.locations[0].id as string;
  const menu = (await a.send("/api/menu")).d.items as { id: string; price: number; discountPercent: number; stock: number | null }[];
  const dish = menu[0];
  const avail = (await a.send(`/api/delivery/availability?locationId=${loc}`)).d;
  const day = (avail?.days ?? []).find((x: { slots: { available: boolean }[] }) => x.slots?.some((s) => s.available !== false));
  const slot = day?.slots.find((s: { available: boolean }) => s.available !== false);
  const base = { name: "Victim A", phone: "+91" + phoneA, deliveryLocationId: loc, paymentMethod: "cod", ...(slot ? { deliveryDate: day.date ?? day.key, deliverySlotId: slot.id } : {}) };
  const placed = await a.send("/api/orders", "POST", { ...base, items: [{ id: dish.id, qty: 1 }], total: 1, price: 1, subtotal: 1, discountTotal: 999, deliveryFee: 0, paymentStatus: "PAID", status: "DELIVERED" });
  ok(placed.status === 200, `(control: A places an order) ${placed.status === 200 ? "" : placed.text.slice(0, 200)}`);
  const order = placed.d.order;
  ok(order.total >= Math.round((dish.price * (100 - dish.discountPercent)) / 100) && order.paymentStatus === "UNPAID" && order.status === "PLACED", "prices, status and 'paid' sent by the browser are ignored");
  ok([401, 403, 404].includes((await b.send(`/api/orders/${order.id}`)).status), "B can't read A's order");
  ok([401, 403, 404].includes((await new Visitor().send(`/api/orders/${order.id}`)).status), "a stranger can't read it either");
  ok(!(await b.send("/api/orders")).text.includes(order.id), "B's order list doesn't include it");
  // Next.js streams these pages, so "not found" arrives in the page rather than as the status.
  const own = await a.send(`/orders/${order.id}/invoice`);
  const other = await b.send(`/orders/${order.id}/invoice`);
  ok(own.text.includes(phoneA) && !other.text.includes(phoneA) && /NEXT_REDIRECT;replace;\/orders;/.test(other.text), "B can't open A's invoice");
  for (const u of [`/s/invoice/${order.id}?k=AAAA`, `/s/invoice/${order.id}`, `/s/label/${order.id}?k=${"A".repeat(32)}`]) {
    const r = await b.send(u);
    ok(/HTTP_ERROR_FALLBACK;404/.test(r.text) && !r.text.includes(phoneA), `${u.slice(0, 10)}… with ${u.includes("k=") ? "a made-up" : "no"} key: not found`);
  }
  ok((await b.send(`/api/pay/${order.id}`, "POST", { k: "A".repeat(32) })).status === 403, "a made-up payment link is refused");
  ok([401, 403].includes((await b.send(`/api/orders/${order.id}/status`, "PATCH", { status: "DELIVERED" })).status) && [401, 403].includes((await b.send(`/api/orders/${order.id}`, "DELETE")).status), "B can't change or delete it");

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const upload = (v: Visitor, bytes: Uint8Array | string, type: string, name: string, kind = "ticket") => {
    const f = new FormData();
    f.append("kind", kind);
    f.append("file", new Blob([typeof bytes === "string" ? bytes : new Uint8Array(bytes)], { type }), name);
    return v.send("/api/uploads", "POST", f);
  };
  const file = (await upload(a, png, "image/png", "private.png")).d.files[0].url as string;
  const ticket = (await a.send("/api/tickets", "POST", { category: "Other", subject: "Private", body: "Private photo", attachments: [file] })).d.ticket;
  ok(!!ticket && (await a.send(file)).status === 200, "(control: A can open their own complaint photo)");
  ok((await b.send(file)).status === 403, "B can't open A's photo");
  ok((await b.send("/api/tickets", "POST", { category: "Other", subject: "Steal", body: "Attach theirs", attachments: [file] })).status === 400, "B can't attach A's photo to get at it");
  const bt = (await b.send("/api/tickets", "POST", { category: "Other", subject: "Mine", body: "My own one" })).d.ticket;
  ok((await b.send(`/api/tickets/${bt.id}`, "PATCH", { message: "x", attachments: [file] })).status === 400 && (await b.send(file)).status === 403, "nor by replying with it");
  ok((await b.send(`/api/tickets/${ticket.id}`, "PATCH", { message: "hello" })).status === 403, "B can't write on A's complaint");
  ok((await b.send(`/api/tickets/${bt.id}`, "PATCH", { status: "CLOSED" })).status === 403 && (await b.send(`/api/tickets/${bt.id}`, "PATCH", { message: "x", internal: true })).status === 403, "customers can't set status or write staff notes");

  section("Money");
  for (const qty of [0, -5, 0.5, 51, "2", 1e9]) ok((await b.send("/api/orders", "POST", { ...base, items: [{ id: dish.id, qty }] })).status === 400, `quantity ${JSON.stringify(qty)} refused`);
  const free = menu.find((m) => m.stock === null || m.stock > 30) ?? dish;
  await db.coupon.create({ data: { code: "ONEUSE", discountType: "FIXED", value: 10, usageLimit: 1, active: true } });
  const buyers = await Promise.all(Array.from({ length: 6 }, () => b.send("/api/orders", "POST", { ...base, items: [{ id: free.id, qty: 1 }], couponCode: "ONEUSE" })));
  ok(buyers.filter((r) => r.status === 200).length === 1, `a one-use coupon sent 6 times at once works once (${buyers.map((r) => r.status).join(" ")})`);
  const orders = await Promise.all(Array.from({ length: 25 }, () => b.send("/api/orders", "POST", { ...base, items: [{ id: "nope", qty: 1 }] })));
  ok(orders.some((o) => o.status === 429), "endless orders are stopped");
  const codes = await Promise.all(Array.from({ length: 40 }, (_, i) => b.send("/api/coupons/validate", "POST", { code: `SAVE${i}`, subtotal: 500 })));
  ok(codes.filter((x) => x.status === 429).length === 10, "guessing coupon codes is stopped");

  const rz = `order_sec${Date.now()}`;
  await db.order.update({ where: { id: order.id }, data: { razorpayOrderId: rz, paymentMethod: "razorpay" } });
  const secret = env("RAZORPAY_KEY_SECRET");
  const sig = (s: string, k = secret) => crypto.createHmac("sha256", k).update(s).digest("hex");
  const pay = (v: Visitor, x: object) => v.send("/api/payments/verify", "POST", { razorpay_order_id: rz, razorpay_payment_id: "pay_x", razorpay_signature: "00", ...x });
  const paid = async () => (await db.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus === "PAID";
  ok((await pay(a, {})).status === 400 && (await pay(a, { razorpay_signature: sig(`${rz}|pay_x`, "wrong") })).status === 400 && !(await paid()), "a made-up payment confirmation doesn't mark an order paid");
  ok((await pay(a, { razorpay_signature: { a: 1 } })).status === 400, "a malformed one is refused");
  ok((await pay(b, { razorpay_signature: sig(`${rz}|pay_x`) })).status === 404 && !(await paid()), "B can't confirm a payment on A's order");
  const hook = JSON.stringify({ event: "order.paid", payload: { payment: { entity: { id: "pay_f", amount: 9_999_900, status: "captured", order_id: rz } }, order: { entity: { id: rz, notes: { orderId: order.id } } } } });
  const hs = env("RAZORPAY_WEBHOOK_SECRET");
  for (const [what, h] of [["no signature", {}], ["an empty signature", { "x-razorpay-signature": "" }], ["a wrong signature", { "x-razorpay-signature": sig(hook, "guess") }], ["a signature made without a secret", { "x-razorpay-signature": sig(hook, "undefined") }]] as const) {
    ok((await new Visitor().send("/api/webhooks/razorpay", "POST", hook, h as Record<string, string>)).status === 400, `Razorpay webhook with ${what} is refused`);
  }
  ok((await new Visitor().send("/api/webhooks/razorpay", "POST", hook.replace("9999900", "1"), { "x-razorpay-signature": sig(hook, hs) })).status === 400, "a signed webhook that was edited is refused");
  const cfBody = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: order.id }, payment: { cf_payment_id: 1, payment_status: "SUCCESS", payment_amount: 99999 } } });
  ok([401, 503].includes((await new Visitor().send("/api/webhooks/cashfree", "POST", cfBody, { "x-webhook-signature": "AAAA", "x-webhook-timestamp": "1" })).status), "a forged Cashfree webhook is refused");
  ok([401, 503].includes((await new Visitor().send("/api/webhooks/whatsapp", "POST", "{}", { "x-hub-signature-256": "sha256=00" })).status), "a forged WhatsApp webhook is refused");
  ok(!(await paid()), "after all of that the order is still unpaid");
  const cheap = JSON.stringify({ event: "order.paid", payload: { payment: { entity: { id: "pay_c", amount: 100, status: "captured", order_id: rz } }, order: { entity: { id: rz, notes: { orderId: order.id } } } } });
  ok((await new Visitor().send("/api/webhooks/razorpay", "POST", cheap, { "x-razorpay-signature": sig(cheap, hs) })).status === 200 && !(await paid()), "a genuine payment of ₹1 doesn't pay a bigger order");

  const plan = await db.subscriptionPlan.create({ data: { name: "Sec Plan", price: 499, interval: "MONTHLY" } });
  const rs = `sub_sec${Date.now()}`;
  const sub = await db.subscription.create({ data: { customerId: b.id, planId: plan.id, status: "CREATED", razorpaySubscriptionId: rs } });
  const start = (v: Visitor) => v.send("/api/subscriptions/verify", "POST", { razorpay_subscription_id: rs, razorpay_payment_id: "pay_sub", razorpay_signature: sig(`pay_sub|${rs}`) });
  ok((await start(a)).status === 403, "A can't activate B's membership");
  ok((await start(b)).status === 200, "(control: the first payment starts it)");
  const soon = new Date(Date.now() + 86_400_000);
  await db.subscription.update({ where: { id: sub.id }, data: { currentEnd: soon } });
  await start(b);
  ok((await db.subscription.findUniqueOrThrow({ where: { id: sub.id } })).currentEnd?.getTime() === soon.getTime(), "sending the same payment again doesn't extend a membership");
  ok((await a.send(`/api/subscriptions/${sub.id}/cancel`, "POST")).status !== 200, "A can't cancel B's membership");
  await db.subscription.update({ where: { id: sub.id }, data: { status: "CANCELLED" } });
  await start(b);
  ok((await db.subscription.findUniqueOrThrow({ where: { id: sub.id } })).status === "CANCELLED", "nor bring a cancelled one back");

  section("Uploads");
  const html = "<html><script>alert(1)</script></html>";
  ok((await upload(b, html, "image/png", "x.png")).status === 415, "a web page dressed up as a PNG is refused");
  ok((await upload(b, html, "application/pdf", "x.pdf")).status === 415, "…or as a PDF");
  ok((await upload(b, "<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>", "image/svg+xml", "x.svg")).status === 415, "SVG pictures (which can hold scripts) are refused");
  ok((await upload(b, html, "text/html", "x.html")).status === 415 && (await upload(b, "MZ", "application/x-msdownload", "x.exe")).status === 415, "web pages and programs are refused");
  const big = new Uint8Array(2 * 1024 * 1024 + 10);
  big.set(png);
  ok((await upload(b, big, "image/png", "big.png")).status === 413, "a file over 2 MB is refused");
  ok((await upload(new Visitor(), png, "image/png", "x.png")).status === 401, "strangers can't upload");
  ok((await upload(b, png, "image/png", "x.png", "menu")).status === 403, "customers can't upload menu photos");
  const nasty = await upload(b, png, "image/png", '../../etc/"passwd\r\nSet-Cookie: x=1');
  const back = nasty.status === 201 ? await b.send(nasty.d.files[0].url) : null;
  ok(!!back && back.headers.get("content-type") === "image/png" && back.headers.get("x-content-type-options") === "nosniff" && !back.headers.get("set-cookie"), "a nasty file name does no harm");
  const ups = await Promise.all(Array.from({ length: 22 }, () => upload(b, png, "image/png", "x.png")));
  ok(ups.some((u) => u.status === 429), "endless uploads are stopped");

  section("Scripts and formulas in what people type");
  const xss = `<img src=x onerror=alert(1)><script>alert(1)</script>`;
  const review = await new Visitor().send("/api/reviews/submit", "POST", { authorName: xss, rating: 5, body: xss });
  await db.review.updateMany({ where: { authorName: xss }, data: { published: true } });
  await db.order.update({ where: { id: order.id }, data: { customerName: xss, address: xss } });
  const doc = await a.send(`/orders/${order.id}/invoice`);
  const label = await admin.send(`/orders/${order.id}/label`);
  ok(review.status === 200 && doc.status === 200 && label.status === 200 && ![doc.text, label.text].some((t) => t.includes("<img src=x")), "scripts in a name are shown as text on invoices and labels");
  await db.order.update({ where: { id: order.id }, data: { customerName: '=HYPERLINK("https://evil.example","Click")' } });
  const csv = (await admin.send("/api/admin/export?type=orders&format=csv")).text;
  ok(csv.includes("'=HYPERLINK") && !/(^|,|")=HYPERLINK/m.test(csv), "a formula in a name is only text in the Excel/CSV export");
  for (const url of ["javascript:alert(1)", "data:text/html,x", "http://evil.example/x.png", "//evil.example/x.png", 'https://x/"onerror=1']) {
    ok((await admin.send("/api/menu", "POST", { name: "X", price: 10, imageUrl: url })).status === 400, `picture address ${url.slice(0, 24)} refused`);
  }

  section("Strange input never crashes a route");
  const odd: unknown[] = [null, [], "text", 5, { id: { $gt: "" } }, { items: "x", phone: 5, name: {}, code: [], status: "NOPE", price: "1e999", message: "\u0000" }];
  const crashes = new Set<string>();
  for (const [v, set] of [[new Visitor(), routes.filter((r) => publicRoute.test(r.url))], [a, routes.filter((r) => /^\/api\/(orders|tickets|subscriptions|coupons|payments|pay|reviews)/.test(r.url))], [admin, routes.filter((r) => !/logout|test-mode|clear|reset|password/.test(r.url))]] as const) {
    await Promise.all(
      set.map(async (r) => {
        for (const m of r.methods.filter((x) => x !== "GET" && x !== "DELETE")) for (const o of odd) if ((await v.send(r.url, m, o)).status === 500) crashes.add(`${m} ${r.url} ${JSON.stringify(o)?.slice(0, 40)}`);
      }),
    );
  }
  ok(!crashes.size, `odd bodies on every route: no crash${crashes.size ? " EXCEPT " + [...crashes].join(" | ") : ""}`);
  const weird = new Set<string>();
  for (const r of routes.filter((x) => x.methods.includes("GET") && !/export|cron/.test(x.url))) {
    for (const q of ["status=NOPE&q=%27%3B DROP TABLE x--&limit=-1&offset=abc&date=zzz&from=zzz&to=zzz&range=zz", "status[]=a&q=%00&page=1e99"]) if ((await admin.send(`${r.url}?${q}`)).status === 500) weird.add(`${r.url}?${q.slice(0, 12)}`);
  }
  ok(!weird.size, `odd searches and SQL tricks: no crash${weird.size ? " EXCEPT " + [...weird].join(" | ") : ""}`);
  ok((await new Visitor().send("/api/reviews/submit", "POST", { authorName: "x", body: "y".repeat(300_000) })).status === 413, "an oversized form is refused");
  const loud = new Visitor();
  let stopped = 0;
  for (let i = 0; i < 14; i++) stopped += (await Promise.all(Array.from({ length: 50 }, () => loud.send("/api/auth/me")))).filter((r) => r.status === 429).length;
  ok(stopped === 100, `700 requests in a minute from one place: ${stopped} refused`);

  section("Pages, headers and exposed files");
  for (const u of ["/", "/staff/login", "/api/menu"]) {
    const h = (await new Visitor().send(u)).headers;
    const p = h.get("content-security-policy") ?? "";
    ok(/default-src 'self'/.test(p) && /frame-ancestors 'none'/.test(p) && /object-src 'none'/.test(p) && h.get("x-frame-options") === "DENY" && /max-age=\d{8}/.test(h.get("strict-transport-security") ?? "") && h.get("x-content-type-options") === "nosniff" && !h.get("x-powered-by"), `${u}: all security headers`);
  }
  const lc = (await fetch(`${BASE}/api/auth/staff/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": newIp() }, body: JSON.stringify({ username: USER, password: PASS }) })).headers.getSetCookie().find((x) => x.startsWith("ela_session")) ?? "";
  ok(/HttpOnly/i.test(lc) && /Secure/i.test(lc) && /SameSite=lax/i.test(lc) && /Max-Age=604800/.test(lc), "the session cookie is HttpOnly, Secure, SameSite, and lasts a week for staff");
  for (const u of ["/.env", "/.git/config", "/.git/HEAD", "/package.json", "/prisma/schema.prisma", "/backup.sql", "/dump.sql", "/.next/server/middleware-manifest.json", "/..%2f.env", "/_next/../.env", "/api/media/..%2f..%2f.env", "/README.md"]) {
    const r = await new Visitor().send(u);
    ok(r.status !== 200 || r.headers.get("content-type")?.includes("html") === true, `${u} isn't served (${r.status})`);
  }
  ok((await new Visitor().send(`/_next/image?url=${encodeURIComponent("https://example.com/a.png")}&w=640&q=75`)).status === 400 && (await new Visitor().send(`/_next/image?url=${encodeURIComponent("http://169.254.169.254/latest/meta-data")}&w=640&q=75`)).status === 400, "our server can't be made to fetch other addresses");
  const secrets = ["JWT_SECRET", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "ADMIN_PASSWORD", "DATABASE_URL"].map(env).filter((s) => s.length > 7);
  const bundle = files(path.join(".next", "static"));
  const leaked = bundle.filter((f) => secrets.some((s) => fs.readFileSync(f).includes(s)));
  ok(!leaked.length && !bundle.some((f) => f.endsWith(".map")), `no secret and no source map in ${bundle.length} browser files`);

  console.log(`\nRESULT: ${passed} passed, ${fails.length} failed`);
  for (const f of fails) console.log("  - " + f);
  await db.$disconnect();
  process.exit(fails.length ? 1 : 0);
}
main().catch((e) => {
  console.error("Security test crashed:", e);
  process.exit(1);
});
