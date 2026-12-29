import type { Metadata } from "next";
import { AdminAppSetup } from "@/components/staff/InstallApp";
import { ADMIN_APP } from "@/lib/admin-app";
import { StaffFrame } from "@/components/staff/StaffShell";
import { NewOrderAlerts } from "@/components/staff/NewOrderAlerts";

export const metadata: Metadata = ADMIN_APP;

/** Keeps the new-order alert alive while admins move between admin pages. */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AdminAppSetup />
      <StaffFrame allow={["admin"]}>{children}</StaffFrame>
      <NewOrderAlerts boardHref="/admin/orders" />
    </>
  );
}
