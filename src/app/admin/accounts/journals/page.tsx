import type { Metadata } from "next";
import { Suspense } from "react";
import { Journals } from "@/components/staff/accounting/Journals";

export const metadata: Metadata = { title: "Manual Journals" };

export default function Page() {
  return (
    <Suspense>
      <Journals />
    </Suspense>
  );
}
