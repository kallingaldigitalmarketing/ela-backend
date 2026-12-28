import type { Metadata } from "next";
import { Suspense } from "react";
import { Bills } from "@/components/staff/accounting/Bills";

export const metadata: Metadata = { title: "Bills" };

export default function Page() {
  return (
    <Suspense>
      <Bills />
    </Suspense>
  );
}
