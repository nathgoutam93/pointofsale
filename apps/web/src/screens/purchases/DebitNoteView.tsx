import { a4InvoiceCss, a4InvoiceHtml, debitNoteDocument, type PurchaseReturn } from "@pos/contracts";
import { useMemo } from "react";
import { IconPrinter } from "../../components/icons";
import { ReceiptPrintStyles } from "../pos/ReceiptPrintStyles";
import { useReceiptSettings } from "../sales/useReceiptSettings";

/**
 * A purchase return's debit note as an A4 page, with the branch's letterhead (name, address lines,
 * logo), to print or save as PDF from the print dialog and send to the supplier.
 */
export function DebitNoteView({ entry, branchId, onClose }: { entry: PurchaseReturn; branchId: string; onClose: () => void }) {
  const settings = useReceiptSettings(branchId);
  const timeZone = settings.businessSettings.data?.timezone;
  const html = useMemo(() => {
    const doc = debitNoteDocument({
      branding: { storeName: settings.storeDisplayName, headerLines: settings.receiptHeaderLines, footerLines: [] },
      debitNoteNo: entry.returnNo,
      createdAt: entry.createdAt,
      buyerGstin: entry.buyerGstin,
      supplierName: entry.supplierName,
      supplierGstin: entry.supplierGstin,
      supplierInvoiceNo: entry.supplierInvoiceNo,
      supplierInvoiceDate: entry.supplierInvoiceDate,
      purchaseNo: entry.purchaseNo,
      lines: entry.lines.map((line) => ({
        name: line.item.name,
        hsn: line.item.hsnCode,
        qty: line.qty,
        unit: line.item.uom,
        taxable: Number(line.amount),
        taxRate: line.taxRate,
        cgst: Number(line.cgstAmount),
        sgst: Number(line.sgstAmount),
        igst: Number(line.igstAmount),
      })),
      reason: entry.reason,
      timeZone,
    });
    // The letterhead and HSN codes always print, whatever the branch's receipt layout leaves out.
    const sections = { ...settings.receiptTemplate.sections, header: true, hsn: true };
    return a4InvoiceHtml(doc, sections, settings.receiptLogoSrc);
  }, [entry, settings.storeDisplayName, settings.receiptHeaderLines, settings.receiptTemplate.sections, settings.receiptLogoSrc, timeZone]);

  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 p-4" data-testid="debit-note">
      <ReceiptPrintStyles css={a4InvoiceCss()} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Debit note {entry.returnNo}</p>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary" onClick={() => window.print()}>
            <IconPrinter width={16} height={16} />
            Print Debit Note
          </button>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <p className="mb-3 text-xs text-slate-500 print:hidden">To send it by email, choose "Save as PDF" in the print dialog.</p>
      {/* Every value in the page is escaped by a4InvoiceHtml. */}
      <div id="printable-invoice" className="mx-auto border border-slate-200 bg-white p-4 shadow-xs" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
