import type { Metadata } from "next";
import { AiTraining } from "@/components/staff/AiTraining";

export const metadata: Metadata = { title: "AI Training" };

export default function Page() {
  return <AiTraining />;
}
