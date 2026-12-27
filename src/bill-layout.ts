import { printedName, type BillLanguage } from './product-names.ts';
import { billCredits, type DocumentData } from './document-html.mjs';
import type { Paper } from './print-device';

export type Row = {
  text: string;
  bold?: boolean;
  center?: boolean;
  cells?: string[];
  style?: 'shop' | 'band' | 'grand' | 'head' | 'item' | 'rule' | 'box' | 'credit';
};
export type Ticket = { rows: Row[]; logo?: string };
const price = (n: number) =>
  (n / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function saleBill(data: DocumentData, d: Record<string, string>, language: BillLanguage): Ticket {
  const { order: o, business: b } = data;
  const rows: Row[] = [];
  const t = (en: string, sinhala: string) =>
    language === 'both' ? en + '\n' + sinhala : language === 'si' ? sinhala : en;
  function center(text?: string, bold = false, style?: Row['style']) {
    if (text) rows.push({ text, bold, center: true, style });
  }
  function pair(text: string, value?: string, bold = false, style?: Row['style']) {
    if (value) rows.push({ text, cells: [value], bold, style });
  }
  center(data.shop_name, true, 'shop');
  center(b?.address);
  center(b?.phone);
  if (b?.whatsapp && b.whatsapp !== b.phone) center('WhatsApp ' + b.whatsapp);
  if (b?.registration_number) center(t('Reg. ', 'ලියාපදිංචි අංකය ') + b.registration_number);
  center(t('RECEIPT / INVOICE', 'විකුණුම් බිල්පත'), true, 'band');
  if (o.cancelled_at) center(t('CANCELLED', 'අවලංගුයි'), true, 'box');
  pair(t('Invoice #', 'බිල් අංකය'), o.id.slice(0, 8).toUpperCase(), true);
  pair(
    t('Date', 'දිනය'),
    new Date(o.created_at)
      .toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Colombo' })
      .replace(',', ''),
  );
  pair(t('Customer', 'පාරිභෝගිකයා'), o.customer_name === 'Walk-in' ? t('Walk-in', 'සාමාන්‍ය') : o.customer_name);
  pair(t('Phone', 'දුරකථනය'), o.customer_phone);
  pair(t('Cashier', 'අයකැමි'), d.cashier);
  const service =
    d.service === 'Dine-in'
      ? t('Dine-in', 'මෙහිදී')
      : d.service === 'Takeaway'
        ? t('Takeaway', 'රැගෙන යාම')
        : d.service === 'Delivery'
          ? t('Delivery', 'බෙදාහැරීම')
          : d.service;
  pair(t('Service', 'සේවාව'), service);
  pair(t('Table / token', 'මේසය / අංකය'), d.tableNumber);
  pair(t('Guests', 'අමුත්තන්'), d.covers);
  pair(t('Room', 'කාමරය'), d.room);
  if (d.arrival && d.departure) center(d.arrival + ' – ' + d.departure);
  rows.push({
    text: t('Item', 'භාණ්ඩය'),
    cells: [t('Qty', 'ගණන'), t('Unit price', 'මිල'), t('Total', 'එකතුව')],
    style: 'head',
    bold: true,
  });
  let qty = 0;
  for (const [i, item] of data.lines.entries()) {
    qty += item.quantity;
    rows.push({
      text: i + 1 + '. ' + printedName(item.description, language),
      cells: [
        String(item.quantity),
        price(item.unit_price_cents),
        price(item.unit_price_cents * item.quantity),
      ],
      style: 'item',
    });
  }
  rows.push({ text: '', style: 'rule' });
  pair(t('Lines', 'අයිතම') + ' ' + data.lines.length, t('Total qty', 'මුළු ප්‍රමාණය') + ' ' + qty);
  const discount = o.discount_cents || 0,
    credits = o.credit_cents || 0,
    refund = o.refunded_cents || 0;
  const balance = o.total_cents - credits - o.paid_cents;
  pair(t('Subtotal', 'එකතුව'), price(o.total_cents + discount));
  if (discount) pair(t('Discount', 'වට්ටම'), '-' + price(discount));
  if (d.rewardPoints) pair(t('Points used', 'භාවිත කළ ලකුණු'),d.rewardPoints);
  pair(t('Grand total', 'මුළු මුදල'), 'Rs. ' + price(o.total_cents), true, 'grand');
  if (credits) pair(t('Credits', 'බැර කළ මුදල'), price(credits));
  pair(
    t('Paid via', 'ගෙවූ ක්‍රමය'),
    d.payment === 'Cash'
      ? t('Cash', 'මුදල්')
      : d.payment === 'Bank transfer'
        ? t('Bank transfer', 'බැංකු හුවමාරුව')
        : d.payment,
  );
  pair(t('Cash tendered', 'දුන් මුදල'), d.cashGiven?.replace(/^LKR\s*/, ''));
  pair(t('Change', 'ඉතිරිය'), d.cashChange?.replace(/^LKR\s*/, ''), true);
  pair(t('Total paid', 'ගෙවූ එකතුව'), price(o.paid_cents));
  if (refund) pair(t('Refunded', 'ආපසු ගෙවූ මුදල'), price(refund));
  if (balance + refund < 0) pair(t('Refund due', 'ආපසු ගෙවිය යුතුයි'), price(-balance - refund), true);
  if (!o.cancelled_at) {
    if (balance > 0) {
      pair(t('Balance due', 'ගෙවිය යුතු ශේෂය'), price(balance), true);
      pair(t('Due date', 'ගෙවිය යුතු දිනය'), o.due_date || '');
    } else if (balance + refund === 0) center(t('PAID IN FULL', 'සම්පූර්ණයෙන් ගෙවා ඇත'), true);
    if (discount && !credits) center(t('You saved', 'ඔබේ ඉතිරිය') + '  Rs. ' + price(discount), true, 'box');
  }
  rows.push({ text: '', style: 'rule' });
  center(b?.receipt_message || t('Thank you! Please visit again.', 'ස්තූතියි! නැවත එන්න.'), true);
  center(b?.return_policy);
  rows.push({ text: '', style: 'rule' });
  for (const credit of billCredits) center(credit, true, 'credit');
  return { rows, logo: data.logo_data_url };
}

// Give product names their own line on rolls. Amounts share fixed column edges throughout.
export function columns(row: Row, paper: Paper) {
  const product = row.cells?.length === 3;
  const split = product && paper !== 'A4';
  const cells = split ? row.cells! : [row.text, ...(row.cells || [])];
  const widths = product ? (split ? [26, 34, 40] : [44, 12, 21, 23]) : row.cells ? [43, 57] : [100];
  return { split, cells, widths };
}
