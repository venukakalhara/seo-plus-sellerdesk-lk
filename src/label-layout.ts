import JsBarcode from 'jsbarcode';
export const formats = {
  '50': { title: '50 × 30 mm sticker', width: 50, height: 30 },
  '40': { title: '40 × 30 mm sticker', width: 40, height: 30 },
  '58': { title: '58 mm continuous roll', width: 48, height: 30 },
  '80': { title: '80 mm continuous roll', width: 72, height: 30 },
  '50x40': { title: '50 × 40 mm sticker', width: 50, height: 40 },
  '60x40': { title: '60 × 40 mm sticker', width: 60, height: 40 },
  A4: { title: 'A4 · 24 labels (3 × 8)', width: 64, height: 33 },
};
export type Format = keyof typeof formats;
export function barcodePlan(code: string, width: number) {
  if (!code) throw Error('No barcode saved. Open Details / cost to generate one.');
  if (!/^[ -~]+$/.test(code) || code !== code.trim())
    throw Error('Code 128 needs printable ASCII without leading or trailing spaces.');
  const target = { encodings: [] as { data: string }[] };
  JsBarcode(target, code, { format: 'CODE128', displayValue: false });
  const bars = target.encodings.map((e) => e.data).join('');
  // Reserve at least ten modules of white space on each side at eight dots per mm.
  const module = Math.min(4, Math.floor(width / (bars.length + 20)));
  if (!bars.length || module < 2)
    throw Error('This code is too long for the label. Choose wider paper or a shorter barcode.');
  return { bars, module, left: Math.floor((width - bars.length * module) / 2) };
}
export type LabelBatch = { code: string; expires: string; qty: number };
export type BatchLimits = Record<string, { picks: LabelBatch[] | null }>;
export function labelBatches(limits: BatchLimits, id: string) {
  const choices: LabelBatch[] = [];
  for (const lot of limits[id]?.picks || []) {
    if (!lot.code.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(lot.expires) || lot.qty <= 0) continue;
    const match = choices.find((x) => x.code === lot.code && x.expires === lot.expires);
    if (match) match.qty += lot.qty;
    else choices.push({ ...lot });
  }
  return choices;
}
export function availableCopies(limits: BatchLimits, id: string, batch: LabelBatch) {
  return labelBatches(limits, id).find((x) => x.code === batch.code && x.expires === batch.expires)?.qty ?? 0;
}
export function labelCanvas(
  format: Format,
  code: string,
  shop: string,
  name: string,
  price: string,
  batch?: LabelBatch,
) {
  const size = formats[format];
  const canvas = document.createElement('canvas');
  canvas.width = size.width * 8;
  canvas.height = size.height * 8;
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d')!;
  const { bars, module, left } = barcodePlan(code, width);
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = 'black';
  ctx.textAlign = 'center';
  function line(text: string, y: number, font: number, bold = false) {
    ctx.font = (bold ? 'bold ' : '') + font + 'px Arial,sans-serif';
    if (ctx.measureText(text).width > (width - 24) * 1.32)
      throw Error('Text is too long. Choose a wider label, one language or hide the shop name.');
    ctx.fillText(text, width / 2, y, width - 24);
  }
  let top = batch ? 8 : 12;
  if (shop) {
    line(shop, top + (batch ? 13 : 15), batch ? 16 : 18, true);
    top += batch ? 21 : 25;
  }
  const parts = name.split('\n');
  if (parts.length > 2) throw Error('Too many lines in product name. Edit the product before printing.');
  if (parts.length === 1) {
    ctx.font = 'bold 20px Arial,sans-serif';
    if (ctx.measureText(name).width > width - 24) {
      const words = name.split(/\s+/);
      let best = Infinity;
      for (let i = 1; i < words.length; i++) {
        const a = words.slice(0, i).join(' '),
          b = words.slice(i).join(' ');
        const longest = Math.max(ctx.measureText(a).width, ctx.measureText(b).width);
        if (longest < best) {
          best = longest;
          parts.splice(0, 2, a, b);
        }
      }
    }
  }
  for (const part of parts) {
    line(part, top + (batch ? 16 : 17), batch ? 19 : 20, true);
    top += batch ? 25 : 28;
  }
  if (batch) {
    if (/[\u0000-\u001f\u007f]/.test(batch.code))
      throw Error('Check the batch number for invalid characters.');
    const lot = 'LOT ' + batch.code,
      exp = 'EXP ' + batch.expires;
    ctx.font = 'bold 17px Arial,sans-serif';
    const combined = lot + '    ' + exp;
    const rows = ctx.measureText(combined).width <= width - 24 ? [combined] : [lot, exp];
    const bottom = height - 9 - rows.length * 20 - (price ? 28 : 0) - 24;
    if (bottom - top < 60) throw Error('Choose a taller sticker, one language or hide the shop name.');
    for (let i = 0; i < bars.length; i++)
      if (bars[i] === '1') ctx.fillRect(left + i * module, top, module, bottom - top);
    line(code, bottom + 19, 18);
    if (price) line(price, bottom + 46, 24, true);
    rows.forEach((text, i) => line(text, height - 10 - (rows.length - 1 - i) * 21, 17, true));
    return canvas;
  }
  const bottom = height - (price ? 70 : 40);
  for (let i = 0; i < bars.length; i++)
    if (bars[i] === '1') ctx.fillRect(left + i * module, top, module, bottom - top);
  line(code, bottom + 23, 20);
  if (price) line(price, height - 13, 25, true);
  return canvas;
}
export function rasterLabel(canvas: HTMLCanvasElement) {
  const { width, height } = canvas,
    stride = width / 8;
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
  const packet = new Uint8Array(8 + stride * height);
  packet.set([29, 118, 48, 0, stride, 0, height & 255, height >> 8]);
  for (let i = 0; i < width * height; i++) if (pixels[i * 4] < 160) packet[8 + (i >> 3)] |= 128 >> (i % 8);
  return packet;
}
export function labelPages(format: Format, images: string[], skip: number) {
  const { width, height } = formats[format];
  const sheet = format === 'A4',
    roll = format === '58' || format === '80';
  const page = sheet ? 'A4' : roll ? 'auto' : width + 'mm ' + height + 'mm';
  const cells = [...Array(sheet ? skip : 0).fill(''), ...images];
  const count = sheet ? 24 : roll ? cells.length : 1;
  const pages = [];
  for (let i = 0; i < cells.length; i += count) {
    pages.push(
      '<section>' +
        cells
          .slice(i, i + count)
          .map((url) => (url ? '<img alt="" src="' + url + '">' : '<div></div>'))
          .join('') +
        '</section>',
    );
  }
  return (
    '<!doctype html><title>Barcode labels</title><style>@page{size:' +
    page +
    ';margin:0}body{margin:0}section{break-after:page;' +
    (sheet ? 'display:grid;grid-template-columns:repeat(3,64mm);gap:2mm;padding:8mm 7mm;' : '') +
    '}section:last-child{break-after:auto}img,div{display:block;break-inside:avoid;margin:auto;width:' +
    width +
    'mm;height:' +
    height +
    'mm;image-rendering:pixelated}</style>' +
    pages.join('')
  );
}
