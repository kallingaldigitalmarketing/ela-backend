import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountingSettings } from "@/components/staff/accounting/Settings";

export const metadata: Metadata = { title: "Accounting Settings" };

export default function Page() {
  return (
    <Suspense>
      <AccountingSettings />
    </Suspense>
  );
}
