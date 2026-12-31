import type { NextConfig } from "next";

const dev = process.env.NODE_ENV === "development";

/**
 * What a page may load, and from where. Everything is our own except the two
 * payment gateways, Google Fonts and pictures (dish photos can be links).
 * Inline scripts have to be allowed because Next.js puts its own on pages that
 * are built ahead of time; scripts from any other site are refused.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""} https://checkout.razorpay.com https://cdn.razorpay.com https://sdk.cashfree.com https://static.cloudflareinsights.com`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  `connect-src 'self' data: blob: https://*.razorpay.com https://*.cashfree.com https://fonts.googleapis.com https://fonts.gstatic.com https://cloudflareinsights.com${dev ? " ws:" : ""}`,
  "frame-src https://*.razorpay.com https://*.cashfree.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://*.razorpay.com https://*.cashfree.com",
  "frame-ancestors 'none'",
  ...(process.env.VERCEL ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  // Two years of HTTPS only. (Browsers ignore this on plain http, so localhost is unaffected.)
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Payment pop-ups keep working; other sites that open ours can't reach into it.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
  // camera=(self): the staff QR scanner needs the camera on our own pages;
  // embedded third-party frames still get nothing.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  // Loaded as it is: bundling it trips over an optional Amazon S3 part we don't use.
  serverExternalPackages: ["exceljs"],
  eslint: {
    // Lint runs in CI / `npm run lint`; don't block production builds on it.
    ignoreDuringBuilds: true,
  },
  // Only our own pictures go through the image optimiser. Linked ones load
  // straight from their site, so nobody can make this server fetch an address.
  images: { formats: ["image/avif", "image/webp"] },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
