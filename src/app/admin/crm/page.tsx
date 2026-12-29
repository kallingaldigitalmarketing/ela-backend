import type { Metadata } from "next";
import { CrmBoard } from "@/components/staff/crm/CrmBoard";

export const metadata: Metadata = { title: "CRM" };

export default function Page() {
  return <CrmBoard />;
}
