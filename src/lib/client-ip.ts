/**
 * The visitor's address, for limits and the audit log. Used by the middleware
 * too, so nothing here may need Node.
 *
 * www.elaandco.com goes through Cloudflare, so Vercel sees Cloudflare's address
 * and the visitor's is in CF-Connecting-IP. Anyone can write that header when
 * calling the .vercel.app address directly, so it only counts when the request
 * really came from Cloudflare (https://www.cloudflare.com/ips).
 */
const CLOUDFLARE_V4 = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
  "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
];
const CLOUDFLARE_V6 = /^(2400:cb00|2606:4700|2803:f800|2405:b500|2405:8100|2a06:98c[0-7]|2c0f:f248):/i;

const toNumber = (ip: string) => ip.split(".").reduce((n, part) => n * 256 + Number(part), 0);
const RANGES = CLOUDFLARE_V4.map((range) => {
  const [ip, bits] = range.split("/");
  return { start: toNumber(ip), size: 2 ** (32 - Number(bits)) };
});

export function isCloudflare(ip: string): boolean {
  if (ip.includes(":")) return CLOUDFLARE_V6.test(ip);
  const n = toNumber(ip);
  return RANGES.some((r) => n >= r.start && n < r.start + r.size);
}

/** One home or phone gets a whole /64 of IPv6 addresses, so those count as one visitor. */
function oneVisitor(ip: string): string {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const all = tail === undefined ? start : [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return all.slice(0, 4).join(":") + "::/64";
}

export function clientIp(req: { headers: Headers }): string {
  // Vercel sets both of these itself, so a visitor can't choose them.
  const direct = req.headers.get("x-real-ip")?.trim() || (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  if (!direct) return "unknown";
  const visitor = isCloudflare(direct) ? req.headers.get("cf-connecting-ip")?.trim() : "";
  return oneVisitor(visitor || direct);
}
