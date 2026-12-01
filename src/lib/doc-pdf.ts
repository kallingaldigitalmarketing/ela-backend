/**
 * Turns a printable page (the element marked data-doc) into a PDF in the
 * browser, so it can be shared as a file — e.g. straight to a label-printer
 * app like Label Expert — instead of downloaded or printed from the browser.
 *
 * The page is captured as the browser draws it (fonts, QR code and all), then
 * placed on paper: a 4×6 in sticker for labels (one page, fitted), A4 for
 * invoices and reports (split across pages when long). Both libraries load only
 * when a PDF is asked for.
 */

export type PdfLayout = "label" | "a4" | "a4-landscape";

/** Width each document is laid out at for paper, whatever the screen size (px). */
const PAPER_WIDTH: Record<PdfLayout, number> = { label: 440, a4: 760, "a4-landscape": 1100 };

export async function documentPdf(el: HTMLElement, layout: PdfLayout, fileName: string): Promise<File> {
  const [{ toCanvas }, { jsPDF }] = await Promise.all([import("html-to-image"), import("jspdf")]);

  // Lay a copy out off-screen at paper width (a phone screen would squeeze it),
  // without the on-screen card's rounded corners and shadow.
  const holder = document.createElement("div");
  holder.style.cssText = `position:fixed;left:-20000px;top:0;width:${PAPER_WIDTH[layout]}px;pointer-events:none`;
  const copy = el.cloneNode(true) as HTMLElement;
  Object.assign(copy.style, { width: `${PAPER_WIDTH[layout]}px`, maxWidth: "none", margin: "0", borderRadius: "0", boxShadow: "none" });
  holder.appendChild(copy);
  document.body.appendChild(holder);
  let canvas: HTMLCanvasElement;
  try {
    await new Promise((r) => requestAnimationFrame(r));
    // Labels go to thermal printers: sharp black edges (PNG, 3×) keep the QR scannable.
    canvas = await toCanvas(copy, { pixelRatio: layout === "label" ? 3 : 2, backgroundColor: "#ffffff" });
  } finally {
    holder.remove();
  }

  const pdf =
    layout === "label"
      ? new jsPDF({ unit: "mm", format: [101.6, 152.4], compress: true }) // 4 × 6 in
      : new jsPDF({ unit: "mm", format: "a4", orientation: layout === "a4-landscape" ? "landscape" : "portrait", compress: true });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const margin = layout === "label" ? 3 : 10;
  const boxW = pageW - 2 * margin;
  const boxH = pageH - 2 * margin;

  if (layout === "label") {
    const fit = Math.min(boxW / canvas.width, boxH / canvas.height);
    const w = canvas.width * fit;
    pdf.addImage(canvas.toDataURL("image/png"), "PNG", margin + (boxW - w) / 2, margin, w, canvas.height * fit, undefined, "MEDIUM");
  } else {
    // Full page width; a long document continues on the next page.
    const scale = boxW / canvas.width;
    const slicePx = Math.floor(boxH / scale);
    for (let y = 0; y < canvas.height; y += slicePx) {
      const slice = document.createElement("canvas");
      slice.width = canvas.width;
      slice.height = Math.min(slicePx, canvas.height - y);
      const ctx = slice.getContext("2d");
      if (!ctx) throw new Error("Couldn't draw the PDF page.");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, slice.width, slice.height);
      ctx.drawImage(canvas, 0, y, canvas.width, slice.height, 0, 0, canvas.width, slice.height);
      if (y > 0) pdf.addPage();
      pdf.addImage(slice.toDataURL("image/jpeg", 0.92), "JPEG", margin, margin, boxW, slice.height * scale);
    }
  }
  return new File([pdf.output("blob")], fileName, { type: "application/pdf" });
}

/** Whether this browser can hand a PDF file to other apps through the share sheet. */
export function canSharePdf(): boolean {
  try {
    return typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [new File(["%PDF"], "x.pdf", { type: "application/pdf" })] });
  } catch {
    return false;
  }
}
