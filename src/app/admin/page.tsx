import { StaffShell } from "@/components/staff/StaffShell";
import { Dashboard } from "@/components/staff/dash/Dashboard";

export default function AdminHomePage() {
  return (
    <StaffShell allow={["admin"]}>
      <Dashboard />
    </StaffShell>
  );
}
