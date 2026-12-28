import { StaffFrame } from "@/components/staff/StaffShell";
import { NewOrderAlerts } from "@/components/staff/NewOrderAlerts";

/** Kitchen board: same new-order alert as the admin panel. */
export default function KitchenLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <StaffFrame allow={["kitchen", "admin"]}>{children}</StaffFrame>
      <NewOrderAlerts boardHref="/kitchen" />
    </>
  );
}
