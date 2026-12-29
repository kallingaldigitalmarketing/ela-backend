import type { Metadata } from "next";
import { CustomerCard } from "@/components/staff/crm/CustomerCard";

export const metadata: Metadata = { title: "Customer Card" };

export default async function Page({ params }: { params: Promise<{ phone: string }> }) {
  const { phone } = await params;
  return <CustomerCard phone={phone} />;
}
