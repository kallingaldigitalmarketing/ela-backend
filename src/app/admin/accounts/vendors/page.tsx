import type { Metadata } from "next";
import { Suspense } from "react";
import { Vendors } from "@/components/staff/accounting/Vendors";

export const metadata: Metadata = { title: "Vendors" };

export default function Page() {
  return (
    <Suspense>
      <Vendors />
    </Suspense>
  );
}
