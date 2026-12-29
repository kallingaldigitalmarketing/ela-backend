import type { Metadata } from "next";
import { AdminAppSetup } from "@/components/staff/InstallApp";
import { ADMIN_APP } from "@/lib/admin-app";

export const metadata: Metadata = { ...ADMIN_APP, title: "Staff", robots: { index: false } };

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AdminAppSetup />
      {children}
    </>
  );
}
