import { money, rpc, db } from './lib';
import { escapeHtml as escape, type DocumentData } from './document-html.mjs';
import { logoData } from './business-logo';
import { preferences, transmit } from './print-device';

import { jobFields } from './BusinessPos';
export type Slip = 'bill' | 'kitchen' | 'dispatch' | 'job';
export function slipsFor(features: string[], details?: Record<string, string>) {
  const list: Slip[] = [];
  if (
    features.includes('dining') ||
    details?.service ||
    details?.tableNumber ||
    details?.kitchen ||
    details?.covers
  )
    list.push('kitchen');
  if (
    features.includes('delivery') ||
    details?.destination ||
    details?.courier ||
    details?.tracking ||
    details?.collection
  )
    list.push('dispatch');
  if (
    details ? jobFields(details).length : features.some((f) => !['counter', 'dining', 'delivery'].includes(f))
  )
    list.push('job');
  return list;
}
type Row = { text: string; bold?: boolean; center?: boolean };
export type Ticket = { rows: Row[]; logo?: string };
export function buildTicket(data: DocumentData, details: Record<string, string>, slip: Slip): Ticket {
  const { business: b, order: o } = data;
  const rows: Row[] = [];
  const line = (text: string, bold = false, center = false) => {
    if (text) rows.push({ text, bold, center });
  };
  const cash = (label: string, amount: number, bold = false) => line(label + '  ' + money(amount), bold);
  line(data.shop_name, true, true);
  if (slip === 'bill') {
    line(b?.address || '', false, true);
    line(b?.phone || b?.whatsapp || '', false, true);
    if (b?.registration_number) line('Reg. ' + b.registration_number, false, true);
  }
  line(
    slip === 'kitchen'
      ? 'KITCHEN TICKET'
      : slip === 'dispatch'
        ? 'DISPATCH SLIP'
        : slip === 'job'
          ? 'JOB / BOOKING SLIP'
          : 'SALES BILL',
    true,
    true,
  );
  if (o.cancelled_at) line('CANCELLED', true, true);
  line(
    '#' +
      o.id.slice(0, 8).toUpperCase() +
      ' · ' +
      new Date(o.created_at).toLocaleString('en-GB', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'Asia/Colombo',
      }),
  );
  line(o.customer_name);
  if (slip !== 'kitchen') line(o.customer_phone);
  if (o.due_date) line('Due ' + o.due_date);
  if (details.service) line(details.service, true);
  if (details.tableNumber) line('Table / token ' + details.tableNumber, true);
  if (slip === 'kitchen') {
    if (details.covers) line('Guests ' + details.covers);
    line(details.kitchen, true);
  }
  if (slip === 'job') for (const value of jobFields(details)) line(value);
  if (slip === 'dispatch') {
    line(details.destination || o.customer_address, true);
    for (const key of ['courier', 'tracking', 'collection', 'site', 'loading'])
      if (details[key]) line(key + ' · ' + details[key]);
  }
  if (slip === 'bill' && details.room)
    line('Room ' + details.room + ' · ' + details.arrival + ' to ' + details.departure);
  line('------------------------------');
  for (const item of data.lines) {
    line(item.quantity + ' × ' + item.description, true);
    if (slip === 'bill')
      line(money(item.unit_price_cents) + ' each   ' + money(item.unit_price_cents * item.quantity));
  }
  line('------------------------------');
  const credits = o.credit_cents || 0,
    refund = o.refunded_cents || 0;
  const due = Math.max(0, o.total_cents - credits - o.paid_cents);
  if (slip === 'bill') {
    if (details.payment) line('Initial payment · ' + details.payment);
    if (details.cashGiven) line('Cash tendered ' + details.cashGiven);
    if (details.cashChange) line('Change ' + details.cashChange, true);
    if (o.discount_cents) {
      cash('Subtotal', o.total_cents + o.discount_cents);
      cash('Discount', o.discount_cents);
    }
    cash('Total', o.total_cents, true);
    if (credits) cash('Credits', credits);
    cash('Paid', o.paid_cents);
    if (refund) cash('Refunded', refund);
    cash('Balance', due, true);
    if (o.paid_cents > o.total_cents - credits + refund)
      cash('Refund due', o.paid_cents - o.total_cents + credits - refund, true);
    line(b?.receipt_message || '', false, true);
    line(b?.return_policy || '');
  } else if (slip === 'dispatch' && !o.cancelled_at) cash('Outstanding', due, true);
  return { rows, logo: data.logo_data_url };
}
export async function loadTicket(id: string, slip: Slip) {
  const [doc, details] = await Promise.all([
    rpc<DocumentData>('order_document', { p_order_id: id, p_payment_id: null }),
    db!.from('orders').select('pos_details').eq('id', id).single(),
  ]);
  if (details.error) throw details.error;
  if (slip === 'bill' && doc.business?.logo_path)
    doc.logo_data_url = await logoData(doc.business.logo_path).catch(() => undefined);
  return buildTicket(doc, details.data.pos_details || {}, slip);
}
export function systemPrint(ticket: Ticket) {
  const { paper } = preferences();
  const frame = document.createElement('iframe');
  frame.title = 'Print bill';
  frame.style.cssText = 'position:fixed;left:-200vw;top:0;width:800px;height:800px;border:0';
  document.body.append(frame);
  const win = frame.contentWindow!;
  const doc = win.document;
  const a4 = paper === 'A4';
  doc.open();
  doc.write(
    '<!doctype html><meta charset="utf-8"><title>SellerDesk bill</title><style>@page{' +
      (a4 ? 'size:A4;margin:16mm' : 'margin:0') +
      '}body{margin:0 auto;padding:2mm 0;color:black;font: ' +
      (a4 ? '13pt' : paper === '58' ? '9pt' : '11pt') +
      ' Arial,sans-serif;width:' +
      (a4 ? '160' : paper === '58' ? '48' : '70') +
      'mm;max-width:100%}div{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.4;break-inside:avoid}.b{font-weight:bold}.c{text-align:center}img{max-height:18mm;max-width:70%;display:block;margin:auto}</style><body>' +
      (ticket.logo && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(ticket.logo)
        ? '<img alt="" src="' + ticket.logo + '">'
        : '') +
      ticket.rows
        .map(
          (r) =>
            '<div class="' + (r.bold ? 'b ' : '') + (r.center ? 'c' : '') + '">' + escape(r.text) + '</div>',
        )
        .join('') +
      '</body>',
  );
  doc.close();
  win.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 500), { once: true });
  setTimeout(() => frame.remove(), 180000);
  return Promise.all([
    doc.fonts.ready,
    ...Array.from(doc.images, (img) => img.decode().catch(() => null)),
  ]).then(() => {
    win.focus();
    win.print();
  });
}
// ESC/POS GS v 0. Rasterize locally so Sinhala and other Unicode text do not depend on printer code pages.
export async function packets(ticket: Ticket, width: 384 | 576) {
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 128;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const output: Uint8Array[] = [new Uint8Array([27, 64])];
  function clear() {
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, width, 128);
    ctx.fillStyle = 'black';
  }
  function capture(h: number) {
    const pixels = ctx.getImageData(0, 0, width, h).data;
    let right = 0;
    for (let i = 0; i < width * h; i++) if (pixels[i * 4] < 155) right = Math.max(right, (i % width) + 1);
    if (!right) {
      output.push(new Uint8Array([27, 74, h]));
      return;
    }
    const stride = Math.ceil(right / 8),
      bytes = new Uint8Array(8 + stride * h);
    bytes.set([29, 118, 48, 0, stride, 0, h, 0]);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < right; x++)
        if (pixels[(y * width + x) * 4] < 155) bytes[8 + y * stride + (x >> 3)] |= 128 >> (x % 8);
    output.push(bytes);
  }
  if (ticket.logo) {
    const img = new Image();
    img.src = ticket.logo;
    try {
      await img.decode();
      clear();
      const scale = Math.min(120 / img.height, (width - 20) / img.width);
      ctx.drawImage(img, (width - img.width * scale) / 2, 0, img.width * scale, img.height * scale);
      capture(128);
    } catch {
      /* Text remains printable without the optional logo. */
    }
  }
  for (const row of ticket.rows) {
    ctx.font = (row.bold ? 'bold ' : '') + (width === 384 ? '20' : '23') + 'px Arial, sans-serif';
    const render = (text: string) => {
      clear();
      ctx.textAlign = row.center ? 'center' : 'left';
      ctx.fillText(text, row.center ? width / 2 : 3, 26, width - 6);
      capture(36);
    };
    for (const paragraph of row.text.split(/\r?\n/)) {
      let text = '';
      for (const word of paragraph.split(/\s+/)) {
        if (text && ctx.measureText(text + ' ' + word).width > width - 8) {
          render(text);
          text = '';
        }
        if (text) text += ' ';
        for (const char of word) {
          if (ctx.measureText(text + char).width > width - 8) {
            render(text);
            text = '';
          }
          text += char;
        }
      }
      if (text) render(text);
    }
  }
  output.push(new Uint8Array([10, 10, 10, 10]));
  return output;
}
export async function printTicket(ticket: Ticket) {
  const { mode, paper } = preferences();
  if (mode === 'system') return systemPrint(ticket);
  if (paper === 'A4') throw new Error('Select 58 or 80 mm for direct printing.');
  await transmit(mode, await packets(ticket, paper === '58' ? 384 : 576));
}
