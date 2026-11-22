import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { buildReport, REPORT_TYPES, type ReportType } from "@/lib/report-data";
import { reportShare, validReportKey } from "@/lib/share-links";
import { siteUrl } from "@/lib/payments";
import { ReportView } from "@/components/docs/ReportView";
import { DocToolbar } from "@/components/docs/DocToolbar";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Report", robots: { index: false, follow: false } };

/** A shared report: live figures, without logging in, for a week after it was shared. */
export default async function SharedReportPage({ params, searchParams }: { params: Promise<{ type: string }>; searchParams: Promise<{ e?: string; k?: string }> }) {
  const [{ type }, { e, k }] = await Promise.all([params, searchParams]);
  if (!REPORT_TYPES.includes(type as ReportType) || !validReportKey(type, e, k)) notFound();
  const report = await buildReport(type as ReportType);
  // Passed on as is: re-sharing never extends the week.
  const share = { ...reportShare(type, report.title), url: `${siteUrl()}/s/report/${type}?e=${e}&k=${k}` };
  return <ReportView report={report} toolbar={<DocToolbar share={share} />} />;
}
