import type { Metadata } from "next";
import { Suspense } from "react";
import { Invoices } from "@/components/staff/accounting/Invoices";

export const metadata: Metadata = { title: "Invoices" };

export default function Page() {
  return (
    <Suspense>
      <Invoices />
    </Suspense>
  );
}
