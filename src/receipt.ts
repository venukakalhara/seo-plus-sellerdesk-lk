import { billLanguage, joinNames } from './product-names';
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
import { saleBill, columns, type Ticket, type Row } from './bill-layout';
import type { Paper } from './print-device';
export type { Ticket } from './bill-layout';
export function buildTicket(data: DocumentData, details: Record<string, string>, slip: Slip): Ticket {
  if (slip === 'bill') return saleBill(data, details, billLanguage());
  const { order: o } = data;
  const rows: Row[] = [];
  const line = (text: string, bold = false, center = false) => {
    if (text) rows.push({ text, bold, center });
  };
  const cash = (label: string, amount: number, bold = false) => line(label + '  ' + money(amount), bold);
  line(data.shop_name, true, true);

  line(
    slip === 'kitchen' ? 'KITCHEN TICKET' : slip === 'dispatch' ? 'DISPATCH SLIP' : 'JOB / BOOKING SLIP',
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

  line('------------------------------');
  for (const item of data.lines) {
    line(item.quantity + ' × ' + item.description, true);
  }
  line('------------------------------');
  const due = Math.max(0, o.total_cents - (o.credit_cents || 0) - o.paid_cents);
  if (slip === 'dispatch' && !o.cancelled_at) cash('Outstanding', due, true);
  return { rows, logo: data.logo_data_url };
}
export async function loadTicket(id: string, slip: Slip) {
  const [doc, details] = await Promise.all([
    rpc<DocumentData>('order_document', { p_order_id: id, p_payment_id: null }),
    db!.from('orders').select('pos_details').eq('id', id).single(),
  ]);
  if (details.error) throw details.error;
  if (slip === 'bill' && doc.business?.logo_path) doc.logo_data_url = await getLogo(doc.business.logo_path);
  return buildTicket(doc, details.data.pos_details || {}, slip);
}
async function getLogo(path: string) {
  try {
    return await logoData(path);
  } catch {
    throw new Error('Shop logo unavailable. Check the logo in Business settings or retry when connected.');
  }
}
export async function sampleTicket() {
  const [shop, profile] = await Promise.all([
    db!.from('shops').select('name').maybeSingle(),
    db!.from('business_profiles').select('*').maybeSingle(),
  ]);
  if (shop.error || profile.error) throw shop.error || profile.error;
  const now = new Date().toISOString();
  const ticket = buildTicket(
    {
      shop_name: shop.data?.name ?? (await rpc<{ name: string }>('cashier_context')).name,
      shop_reference: '',
      business: profile.data,
      logo_data_url: profile.data?.logo_path ? await getLogo(profile.data.logo_path) : undefined,
      generated_at: now,
      receipt: null,
      order: {
        id: 'TEST-001',
        customer_name: 'Walk-in',
        customer_phone: '',
        customer_address: '',
        created_at: now,
        due_date: null,
        total_cents: 88000,
        paid_cents: 88000,
        discount_cents: 2000,
      },
      lines: [
        { description: joinNames('Ceylon tea', 'ලංකා තේ'), quantity: 2, unit_price_cents: 15000 },
        { description: joinNames('Chocolate cake', 'චොකලට් කේක්'), quantity: 1, unit_price_cents: 60000 },
      ],
    },
    { payment: 'Cash', cashGiven: '1,000.00', cashChange: '120.00' },
    'bill',
  );
  ticket.rows.unshift({ text: 'TEST PRINT · No sale recorded', center: true, bold: true });
  return ticket;
}
export function receiptHtml(ticket: Ticket, paper: Paper) {
  const a4 = paper === 'A4';
  const logo =
    ticket.logo && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(ticket.logo)
      ? '<img alt="" src="' + ticket.logo + '">'
      : '';
  return `<!doctype html><meta charset="utf-8"><title>SellerDesk bill</title><style>
 @page{${a4 ? 'size:A4;margin:16mm' : 'margin:0'}}
 body{margin:0 auto;padding:2mm 0 4mm;color:#000;background:white;font:${a4 ? '12pt' : paper === '58' ? '8pt' : '10pt'}/1.45 Arial,sans-serif;font-variant-numeric:tabular-nums;width:${a4 ? 170 : paper === '58' ? 48 : 70}mm;max-width:100%}
 img{display:block;margin:0 auto 1.5mm;max-height:${a4 ? 28 : 17}mm;max-width:75%}
 section{break-inside:avoid;overflow-wrap:anywhere;white-space:pre-wrap}
 .bold,.item span:last-child{font-weight:bold}
 .center{text-align:center}
 .credit{font-size:.88em;font-style:italic;line-height:1.3}
 .credit+.credit{break-before:avoid}
 .shop{font-size:1.45em;line-height:1.2;margin-bottom:1mm}
 .band,.head,.grand{border-block:1.3px solid;padding:.7mm 0;margin:1mm 0;break-after:avoid}
 .band{border-block-style:dashed;letter-spacing:.06em}
 .grand{font-size:1.15em}
 .box{border:1.5px solid;padding:1mm;margin-top:1mm;font-size:1.1em}
 .rule{border-top:1px dashed;margin:1mm 0}
 .item{padding:.6mm 0}
 .item+.item{border-top:1px dotted}
 div{display:grid;align-items:baseline}
 span+span{text-align:right;padding-left:.5mm}
 .item span,.grand span:last-child{white-space:nowrap}
 .item span:first-child{white-space:normal}
 </style><body>${logo}${ticket.rows
   .map((r) => {
     const { cells, widths, split } = columns(r, paper);
     const grid = widths.map((w) => w + '%').join(' ');
     return (
       '<section class="' +
       (r.bold ? 'bold ' : '') +
       (r.center ? 'center ' : '') +
       (r.style || '') +
       '">' +
       (split ? escape(r.text) : '') +
       '<div style="grid-template-columns:' +
       grid +
       '">' +
       cells
         .map((v, i) => {
           const limit =
             (widths[i] * (a4 ? 0.65 : paper === '58' ? 0.28 : 0.33)) / (r.style === 'grand' ? 1.15 : 1);
           const scale =
             (split || i > 0) && /^[\d., Rs-]+$/.test(v) && v.length > limit ? limit / v.length : 1;
           return '<span style="font-size:' + scale + 'em">' + escape(v) + '</span>';
         })
         .join('') +
       '</div></section>'
     );
   })
   .join('')}</body>`;
}
export function systemPrint(ticket: Ticket) {
  return printDocument(receiptHtml(ticket, preferences().paper), 'Print bill');
}
export function printDocument(html: string, title: string, strict = false) {
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.style.cssText = 'position:fixed;left:-200vw;top:0;width:800px;height:800px;border:0';
  document.body.append(frame);
  const win = frame.contentWindow!;
  const doc = win.document;
  doc.open();
  doc.write(html);
  doc.close();
  win.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 500), { once: true });
  setTimeout(() => frame.remove(), 180000);
  return Promise.all([
    doc.fonts.ready,
    ...Array.from(doc.images, (img) =>
      img.decode().catch(() => {
        if (strict) {
          frame.remove();
          throw new Error('Could not prepare labels. Please retry.');
        }
      }),
    ),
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
    const black = (i: number) => pixels[i * 4] * 3 + pixels[i * 4 + 1] * 6 + pixels[i * 4 + 2] < 1600;
    let right = 0;
    for (let i = 0; i < width * h; i++) if (black(i)) right = Math.max(right, (i % width) + 1);
    if (!right) {
      output.push(new Uint8Array([27, 74, h]));
      return;
    }
    const stride = Math.ceil(right / 8),
      bytes = new Uint8Array(8 + stride * h);
    bytes.set([29, 118, 48, 0, stride, 0, h, 0]);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < right; x++)
        if (black(y * width + x)) bytes[8 + y * stride + (x >> 3)] |= 128 >> (x % 8);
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
  function rule(dashed = false) {
    clear();
    ctx.setLineDash(dashed ? [7, 5] : []);
    ctx.fillStyle = 'black';
    ctx.beginPath();
    ctx.moveTo(2, 5.5);
    ctx.lineTo(width - 2, 5.5);
    ctx.stroke();
    ctx.setLineDash([]);
    capture(11);
  }
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
  function wrap(value: string, max: number) {
    const lines: string[] = [];
    for (const paragraph of value.split(/\r?\n/)) {
      let line = '';
      for (const word of paragraph.split(/\s+/)) {
        if (line && ctx.measureText(line + ' ' + word).width > max) {
          lines.push(line);
          line = '';
        }
        if (ctx.measureText(word).width > max) {
          for (const c of segmenter
            ? Array.from(segmenter.segment(word), (s) => s.segment)
            : Array.from(word)) {
            if (line && ctx.measureText(line + c).width > max) {
              lines.push(line);
              line = '';
            }
            line += c;
          }
        } else line += (line ? ' ' : '') + word;
      }
      if (line) lines.push(line);
    }
    return lines;
  }
  for (const row of ticket.rows) {
    const { style } = row;
    if (style === 'rule') {
      rule(true);
      continue;
    }
    const framed = ['band', 'head', 'grand', 'box'].includes(style || '');
    if (framed || style === 'item') rule(style === 'band' || style === 'item');
    const size =
      style === 'credit'
        ? width === 384
          ? 18
          : 21
        : (width === 384 ? 21 : 24) + (style === 'shop' ? 10 : style === 'grand' || style === 'box' ? 3 : 0);
    const h = Math.ceil(size * 1.55);
    const { split, cells, widths } = columns(row, width === 384 ? '58' : '80');
    function render(values: string[], percent: number[], numbers = false) {
      ctx.font =
        (style === 'credit' ? 'italic ' : '') + (row.bold ? 'bold ' : '') + size + 'px Arial,sans-serif';
      const limits = percent.map((p) => (width * p) / 100 - 10);
      const lines = values.map((v, i) =>
        numbers || (i > 0 && /^[\d., Rs-]+$/.test(v)) ? [v] : wrap(v, limits[i]),
      );
      for (let j = 0; j < Math.max(...lines.map((l) => l.length)); j++) {
        clear();
        let x = 0;
        if (style === 'box') {
          ctx.fillRect(2, 0, 1, h);
          ctx.fillRect(width - 3, 0, 1, h);
        }
        lines.forEach((parts, i) => {
          const right = x + (width * percent[i]) / 100;
          ctx.textAlign = row.center ? 'center' : i ? 'right' : 'left';
          ctx.font =
            (style === 'credit' ? 'italic ' : '') +
            (row.bold || (numbers && i === 2) ? 'bold ' : '') +
            size +
            'px Arial,sans-serif';
          ctx.fillText(
            parts[j] || '',
            row.center ? width / 2 : i ? right - 5 : x + 5,
            Math.floor(h * 0.72),
            limits[i],
          );
          x = right;
        });
        capture(h);
      }
    }
    if (split) render([row.text], [100]);
    render(cells, widths, style === 'item');
    if (framed) rule(style === 'band');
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
