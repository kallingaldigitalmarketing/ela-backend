import type { Metadata } from "next";
import { Suspense } from "react";
import { Payments } from "@/components/staff/accounting/Payments";

export const metadata: Metadata = { title: "Payments Received" };

export default function Page() {
  return (
    <Suspense>
      <Payments />
    </Suspense>
  );
}
