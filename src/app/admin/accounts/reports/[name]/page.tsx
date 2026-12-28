import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { ReportPage } from "@/components/staff/accounting/Reports";
import { REPORT_LIST } from "@/lib/accounting/report-list";

type Props = { params: Promise<{ name: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { name } = await params;
  return { title: REPORT_LIST.find((r) => r.name === name)?.title ?? "Report" };
}

export default async function Page({ params }: Props) {
  const { name } = await params;
  const report = REPORT_LIST.find((r) => r.name === name);
  if (!report) notFound();
  return (
    <Suspense>
      <ReportPage key={report.name} name={report.name} />
    </Suspense>
  );
}
