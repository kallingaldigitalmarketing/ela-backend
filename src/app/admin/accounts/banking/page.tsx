import type { Metadata } from "next";
import { Suspense } from "react";
import { Banking } from "@/components/staff/accounting/Banking";

export const metadata: Metadata = { title: "Banking" };

export default function Page() {
  return (
    <Suspense>
      <Banking />
    </Suspense>
  );
}
