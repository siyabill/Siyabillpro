import { DBBill } from '../db/types';
import { fastFormatDate } from './reportHelpers';

export interface Gstr1ExportOptions {
  bills: DBBill[];
  startDate: string;
  endDate: string;
  restaurantName?: string;
  gstNumber?: string;
  defaultGstRate?: number;
}

const round2 = (n: number): number => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

/**
 * Generates a CA-ready 3-sheet GSTR-1 Excel workbook (.xlsx) using `write-excel-file/browser`
 * (zero vulnerable xlsx/SheetJS dependency, strict literal String/Number cell types).
 */
export async function downloadGstr1Workbook(options: Gstr1ExportOptions): Promise<void> {
  const { bills, startDate, endDate, restaurantName = 'Restaurant', gstNumber = '', defaultGstRate = 5 } = options;
  const { default: writeXlsxFile } = await import('write-excel-file/browser');

  const sortedBills = [...bills].sort((a, b) => a.timestamp - b.timestamp);
  const activeBills = sortedBills.filter(b => b.data?.status !== 'cancelled');
  const cancelledCount = sortedBills.length - activeBills.length;

  let totalTaxable = 0;
  let totalDiscount = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalInvoiceValue = 0;

  const rateMap = new Map<number, { count: number; taxable: number; cgst: number; sgst: number; totalTax: number }>();

  const registerDataRows = sortedBills.map(b => {
    const isCancelled = b.data?.status === 'cancelled';
    const subtotal = Number(b.subtotal || 0);
    const discount = Number(b.discount || 0);
    const tax = Number(b.tax || 0);
    const total = Number(b.total || 0);
    const taxable = Math.max(0, round2(subtotal - discount));
    const cgst = round2(tax / 2);
    const sgst = round2(tax - cgst);
    const effectiveRate = taxable > 0 && tax > 0 ? round2((tax / taxable) * 100) : (tax > 0 ? defaultGstRate : 0);

    if (!isCancelled) {
      totalTaxable += taxable;
      totalDiscount += discount;
      totalCgst += cgst;
      totalSgst += sgst;
      totalInvoiceValue += total;

      const bucketKey = Math.round(effectiveRate * 2) / 2;
      const prev = rateMap.get(bucketKey) || { count: 0, taxable: 0, cgst: 0, sgst: 0, totalTax: 0 };
      rateMap.set(bucketKey, {
        count: prev.count + 1,
        taxable: round2(prev.taxable + taxable),
        cgst: round2(prev.cgst + cgst),
        sgst: round2(prev.sgst + sgst),
        totalTax: round2(prev.totalTax + tax),
      });
    }

    const invoiceNo = b.billNumber ? String(b.billNumber).padStart(6, '0') : String(b.id).slice(-6);
    const invoiceType = tax > 0 ? 'Tax Invoice' : 'Bill of Supply';

    return [
      { type: String, value: fastFormatDate(b.timestamp) },
      { type: String, value: invoiceNo },
      { type: String, value: invoiceType },
      { type: String, value: String(b.tableId ?? '') },
      { type: String, value: String(b.customerName || '-') },
      { type: String, value: String(b.customerPhone || '-') },
      { type: String, value: String(b.paymentMethod || '') },
      { type: Number, value: round2(discount) },
      { type: Number, value: taxable },
      { type: Number, value: effectiveRate },
      { type: Number, value: cgst },
      { type: Number, value: sgst },
      { type: Number, value: round2(tax) },
      { type: Number, value: round2(total) },
      { type: String, value: isCancelled ? 'Cancelled' : 'Active' },
    ];
  });

  const bold = (value: string) => ({ value, fontWeight: 'bold' as const });

  const summarySheet = [
    [bold('GSTR-1 / CA Sales Summary'), bold('Value')],
    [{ type: String, value: 'Business Name' }, { type: String, value: restaurantName }],
    [{ type: String, value: 'GSTIN' }, { type: String, value: gstNumber || 'Not Configured' }],
    [{ type: String, value: 'Period' }, { type: String, value: `${startDate} to ${endDate}` }],
    [{ type: String, value: 'Active Invoices' }, { type: Number, value: activeBills.length }],
    [{ type: String, value: 'Cancelled Invoices' }, { type: Number, value: cancelledCount }],
    [{ type: String, value: 'Total Discount (INR)' }, { type: Number, value: round2(totalDiscount) }],
    [{ type: String, value: 'Total Taxable Value (INR)' }, { type: Number, value: round2(totalTaxable) }],
    [{ type: String, value: 'Total CGST (INR)' }, { type: Number, value: round2(totalCgst) }],
    [{ type: String, value: 'Total SGST (INR)' }, { type: Number, value: round2(totalSgst) }],
    [{ type: String, value: 'Total GST (INR)' }, { type: Number, value: round2(totalCgst + totalSgst) }],
    [{ type: String, value: 'Grand Total Invoice Value (INR)' }, { type: Number, value: round2(totalInvoiceValue) }],
  ];

  const registerSheet = [
    [
      bold('Date'), bold('Invoice No'), bold('Invoice Type'), bold('Table / Type'),
      bold('Customer'), bold('Phone'), bold('Payment'), bold('Discount'),
      bold('Taxable Value'), bold('GST Rate %'), bold('CGST'), bold('SGST'),
      bold('Total GST'), bold('Invoice Value'), bold('Status'),
    ],
    ...registerDataRows,
  ];

  const hsnRateRows = Array.from(rateMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rate, stats]) => [
      { type: String, value: '996331' }, // Standard Indian SAC for restaurant food & beverage service
      { type: Number, value: rate },
      { type: Number, value: stats.count },
      { type: Number, value: stats.taxable },
      { type: Number, value: stats.cgst },
      { type: Number, value: stats.sgst },
      { type: Number, value: stats.totalTax },
    ]);

  const rateSheet = [
    [
      bold('SAC Code'), bold('GST Rate %'), bold('Invoice Count'),
      bold('Taxable Value'), bold('CGST'), bold('SGST'), bold('Total GST'),
    ],
    ...hsnRateRows,
  ];

  const fileName = `GSTR1_Report_${startDate}_to_${endDate}.xlsx`;
  await writeXlsxFile([
    { sheet: 'GSTR-1 Summary', data: summarySheet },
    { sheet: 'B2CS Invoice Register', data: registerSheet },
    { sheet: 'Rate-Wise SAC Summary', data: rateSheet },
  ]).toFile(fileName);
}
