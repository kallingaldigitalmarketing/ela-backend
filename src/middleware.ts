import { NextResponse, type NextRequest } from "next/server";
import { jwtVerify } from "jose";
import { clientIp } from "@/lib/client-ip";

const COOKIE = "ela_session";

type Role = "customer" | "kitchen" | "admin";

async function getRole(req: NextRequest): Promise<Role | null> {
  const token = req.cookies.get(COOKIE)?.value;
  const secret = process.env.JWT_SECRET;
  if (!token || !secret) return null;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"] });
    // A Test Mode login is worthless without the test cookie (and the other way round).
    if (Boolean(payload.test) !== Boolean(req.cookies.get("ela_test")?.value)) return null;
    return (payload.role as Role) ?? null;
  } catch {
    return null;
  }
}

/** Called by other servers (each checks a signature), or by Cashfree sending the customer back with a form. */
const FROM_OUTSIDE = /^\/api\/(webhooks\/|subscriptions\/cashfree\/return$)/;
const MAX_BODY = 200_000; // bytes; plenty for any form on the site
const PER_MINUTE = 600; // requests per visitor address, per server

const seen = new Map<string, { count: number; reset: number }>();
/** A first, rough brake on floods. The strict limits (logins, codes, orders…) are counted in the database by each route. */
function flooding(req: NextRequest): boolean {
  const ip = clientIp(req);
  const now = Date.now();
  const s = seen.get(ip);
  if (s && s.reset > now) return ++s.count > PER_MINUTE;
  if (seen.size > 5000) for (const [k, v] of seen) if (v.reset <= now) seen.delete(k);
  if (seen.size > 20_000) seen.clear();
  seen.set(ip, { count: 1, reset: now + 60_000 });
  return false;
}

/** A change asked for by a page of another website (which would carry the visitor's cookie along). */
function fromAnotherSite(req: NextRequest): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return false;
  const origin = req.headers.get("origin");
  if (!origin) return ["cross-site", "same-site"].includes(req.headers.get("sec-fetch-site") ?? "");
  try {
    return new URL(origin).host !== (req.headers.get("x-forwarded-host") || req.headers.get("host"));
  } catch {
    return true; // "null", or not an address at all
  }
}

function guardApi(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (FROM_OUTSIDE.test(pathname)) return NextResponse.next();
  if (flooding(req)) return NextResponse.json({ error: "Too many requests. Please wait a minute." }, { status: 429, headers: { "Retry-After": "60" } });
  if (fromAnotherSite(req)) return NextResponse.json({ error: "This request came from another website." }, { status: 403 });
  // The database can't store a NUL, and a date that isn't one can't be searched for.
  const q = req.nextUrl.searchParams;
  if (/%00/.test(req.nextUrl.href) || ["from", "to", "date"].some((k) => q.get(k) && Number.isNaN(Date.parse(q.get(k)!)))) {
    return NextResponse.json({ error: "Invalid search" }, { status: 400 });
  }
  // Files have their own limits, and staff screens send long lists.
  if (pathname !== "/api/uploads" && !pathname.startsWith("/api/admin/") && Number(req.headers.get("content-length")) > MAX_BODY) {
    return NextResponse.json({ error: "That is too much data." }, { status: 413 });
  }
  return NextResponse.next();
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith("/api/")) return guardApi(req);
  const role = await getRole(req);

  const deny = (to: string) => {
    const url = req.nextUrl.clone();
    url.pathname = to;
    url.search = "";
    return NextResponse.redirect(url);
  };

  const isStaff = role === "admin" || role === "kitchen";
  // Staff open invoices and delivery labels for any order; each page re-checks ownership.
  const staffViewableOrderDoc = /^\/orders\/[^/]+\/(invoice|label)$/.test(pathname);

  if (pathname.startsWith("/admin")) {
    if (role !== "admin") return deny("/staff/login");
  } else if (pathname.startsWith("/kitchen")) {
    if (!isStaff) return deny("/staff/login");
  } else if (pathname.startsWith("/orders") || pathname.startsWith("/support")) {
    if (staffViewableOrderDoc && isStaff) return NextResponse.next();
    if (role !== "customer") {
      const url = req.nextUrl.clone();
      url.pathname = "/login";
      url.search = `?next=${pathname}`;
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*", "/admin/:path*", "/kitchen/:path*", "/orders/:path*", "/support/:path*"],
};
