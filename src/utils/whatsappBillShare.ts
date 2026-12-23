import { DBBill } from '../db/types';
import { OrderItem } from '../types';

export interface WhatsAppBillPayload {
  bill: Pick<
    DBBill,
    'id' | 'billNumber' | 'tableId' | 'items' | 'subtotal' | 'tax' | 'discount' | 'total' | 'paymentMethod' | 'timestamp' | 'customerName' | 'customerPhone' | 'data'
  >;
  restaurantName?: string;
  gstNumber?: string;
  thankYouMessage?: string;
  upiId?: string;
  overridePhone?: string;
}

const getItemName = (item: OrderItem): string =>
  item?.menuItem?.name || (item as unknown as { name?: string })?.name || 'Item';

const getItemPrice = (item: OrderItem): number =>
  Number(item?.menuItem?.price ?? (item as unknown as { price?: number })?.price ?? 0);

/**
 * Formats an Indian WhatsApp destination number (`91XXXXXXXXXX`) or returns `''`
 * so wa.me opens the chat picker if no valid 10-digit phone is available.
 */
export function normalizeWhatsAppPhone(rawPhone?: string): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return '';
}

export function buildWhatsAppBillMessage(payload: WhatsAppBillPayload): string {
  const { bill, restaurantName = 'Restaurant POS', gstNumber, thankYouMessage, upiId } = payload;
  const isCancelled = bill.data?.status === 'cancelled';
  const billNo = bill.billNumber ? String(bill.billNumber).padStart(6, '0') : String(bill.id).slice(-6);
  const dateText = new Date(bill.timestamp || Date.now()).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const lines: string[] = [];
  lines.push(`*${restaurantName.toUpperCase()}*`);
  if (gstNumber) lines.push(`GSTIN: ${gstNumber}`);
  if (isCancelled) lines.push(`*** CANCELLED BILL ***`);
  lines.push(`---------------------------`);
  lines.push(`Bill No: #${billNo}`);
  lines.push(`Date: ${dateText}`);
  if (bill.tableId !== undefined && bill.tableId !== null && String(bill.tableId) !== '') {
    lines.push(`Table/Type: ${bill.tableId}`);
  }
  if (bill.customerName) lines.push(`Customer: ${bill.customerName}`);
  lines.push(`---------------------------`);

  const items = Array.isArray(bill.items) && bill.items.length > 0
    ? bill.items
    : (Array.isArray(bill.data?.items) ? bill.data.items : []);

  for (const item of items) {
    const qty = Number(item.quantity || 0);
    const price = getItemPrice(item);
    const lineTotal = qty * price;
    lines.push(`${getItemName(item)} x${qty} = Rs.${lineTotal.toFixed(2)}`);
  }

  lines.push(`---------------------------`);
  lines.push(`Subtotal: Rs.${Number(bill.subtotal || 0).toFixed(2)}`);
  if (Number(bill.discount || 0) > 0) {
    lines.push(`Discount: -Rs.${Number(bill.discount || 0).toFixed(2)}`);
  }
  if (Number(bill.tax || 0) > 0) {
    lines.push(`GST: Rs.${Number(bill.tax || 0).toFixed(2)}`);
  }
  lines.push(`*TOTAL: Rs.${Number(bill.total || 0).toFixed(2)}*`);
  lines.push(`Payment: ${bill.paymentMethod || 'Cash'}`);

  if (upiId && !isCancelled && (bill.paymentMethod === 'Unpaid' || bill.paymentMethod === 'Credit')) {
    lines.push(`Pay via UPI: ${upiId}`);
  }

  lines.push(`---------------------------`);
  lines.push(thankYouMessage || 'Thank you! Visit again.');
  return lines.join('\n');
}

export function buildWhatsAppBillUrl(payload: WhatsAppBillPayload): string {
  const phone = normalizeWhatsAppPhone(payload.overridePhone || payload.bill.customerPhone);
  const text = encodeURIComponent(buildWhatsAppBillMessage(payload));
  return phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
}

export function shareBillOnWhatsApp(payload: WhatsAppBillPayload): void {
  const url = buildWhatsAppBillUrl(payload);
  window.open(url, '_blank', 'noopener,noreferrer');
}
