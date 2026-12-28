import type { Metadata } from "next";
import { Suspense } from "react";
import { CustomerBalances } from "@/components/staff/accounting/Customers";

export const metadata: Metadata = { title: "Customer Balances" };

export default function Page() {
  return (
    <Suspense>
      <CustomerBalances />
    </Suspense>
  );
}
