import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountingDashboard } from "@/components/staff/accounting/Dashboard";

export const metadata: Metadata = { title: "Accounting" };

export default function Page() {
  return (
    <Suspense>
      <AccountingDashboard />
    </Suspense>
  );
}
