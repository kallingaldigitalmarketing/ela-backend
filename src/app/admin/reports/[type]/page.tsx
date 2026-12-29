import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getSession } from "@/lib/auth";
import { buildReport, REPORT_TYPES, type ReportType } from "@/lib/report-data";
import { reportShare } from "@/lib/share-links";
import { ReportView } from "@/components/docs/ReportView";
import { DocToolbar } from "@/components/docs/DocToolbar";

export const dynamic = "force-dynamic";

/** Print-ready report — use the browser's "Save as PDF" to get a PDF export. */
export default async function ReportPage({ params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  const s = await getSession();
  if (s?.role !== "admin") redirect("/staff/login");
  if (!REPORT_TYPES.includes(type as ReportType)) notFound();

  const report = await buildReport(type as ReportType);
  const back = (
    <Link href="/admin/orders" className="inline-flex items-center gap-2 text-sm text-foreground/70 hover:text-foreground">
      <ArrowLeft className="h-4 w-4" /> Back to admin
    </Link>
  );
  return <ReportView report={report} toolbar={<DocToolbar back={back} share={reportShare(type, report.title)} />} />;
}
