import type { Metadata } from "next";
import { Suspense } from "react";
import { ChartOfAccounts } from "@/components/staff/accounting/Chart";

export const metadata: Metadata = { title: "Chart Of Accounts" };

export default function Page() {
  return (
    <Suspense>
      <ChartOfAccounts />
    </Suspense>
  );
}
