import type { Metadata } from "next";
import { Suspense } from "react";
import { Expenses } from "@/components/staff/accounting/Expenses";

export const metadata: Metadata = { title: "Expenses" };

export default function Page() {
  return (
    <Suspense>
      <Expenses />
    </Suspense>
  );
}
