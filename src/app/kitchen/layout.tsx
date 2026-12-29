import type { Metadata } from "next";
import { AdminAppSetup } from "@/components/staff/InstallApp";
import { ADMIN_APP } from "@/lib/admin-app";
import { StaffFrame } from "@/components/staff/StaffShell";
import { NewOrderAlerts } from "@/components/staff/NewOrderAlerts";

export const metadata: Metadata = ADMIN_APP;

/** Kitchen board: same new-order alert as the admin panel. */
export default function KitchenLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AdminAppSetup />
      <StaffFrame allow={["kitchen", "admin"]}>{children}</StaffFrame>
      <NewOrderAlerts boardHref="/kitchen" />
    </>
  );
}
