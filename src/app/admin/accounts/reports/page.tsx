import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportIndex } from "@/components/staff/accounting/Reports";

export const metadata: Metadata = { title: "Accounting Reports" };

export default function Page() {
  return (
    <Suspense>
      <ReportIndex />
    </Suspense>
  );
}
