import { StaffFrame } from "@/components/staff/StaffShell";
import { NewOrderAlerts } from "@/components/staff/NewOrderAlerts";

/** Keeps the new-order alert alive while admins move between admin pages. */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <StaffFrame allow={["admin"]}>{children}</StaffFrame>
      <NewOrderAlerts boardHref="/admin" />
    </>
  );
}
