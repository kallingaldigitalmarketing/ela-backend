import type { Metadata } from "next";

/** Staff pages install as their own app, separate from the customer website. */
export const ADMIN_APP: Metadata = {
  manifest: "/admin.webmanifest",
  icons: { icon: "/brand/admin-192.png", apple: "/brand/admin-apple.png" },
  appleWebApp: { capable: true, title: "Ela Admin", statusBarStyle: "default" },
};
