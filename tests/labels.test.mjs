import test from 'node:test';
import assert from 'node:assert/strict';
import { barcodePlan, formats, labelPages, rasterLabel } from '../src/label-layout.ts';

test('Code 128 preserves leading zeros, quiet zones and whole printer dots on every size', () => {
  for (const { width } of Object.values(formats)) {
    for (const value of ['000000004321', 'AB-123', '1234567890123']) {
      const { bars, module, left } = barcodePlan(value, width * 8);
      assert.match(bars, /^[01]+1100011101011$/);
      assert.ok(Number.isInteger(module) && module >= 2);
      assert.ok(left >= module * 10 && width * 8 - left - bars.length * module >= module * 10);
    }
  }
  assert.notEqual(barcodePlan('0012', 384).bars, barcodePlan('12', 384).bars);
  for (const invalid of ['', 'bad\ncode', 'තේ', 'X'.repeat(90)])
    assert.throws(() => barcodePlan(invalid, 384));
});
test('A4 skip positions count only on first sheet and stickers get one page each', () => {
  const jobs = Array(26).fill('data:image/png;base64,AAAA');
  const count = (html, part) => html.split(part).length - 1;
  const a4 = labelPages('A4', jobs, 23);
  assert.equal(count(a4, '<section>'), 3);
  assert.equal(count(a4, '<img '), 26);
  assert.equal(count(a4, '<div>'), 23);
  assert.equal(count(labelPages('50', jobs, 23), '<section>'), 26);
  assert.equal(count(labelPages('80', jobs, 23), '<section>'), 1);
});
test('Raster labels encode MSB first with correct ESC/POS width and height', () => {
  const data = new Uint8Array(64).fill(255);
  data[0] = data[28] = data[60] = 0;
  const fake = { width: 8, height: 2, getContext: () => ({ getImageData: () => ({ data }) }) };
  assert.deepEqual([...rasterLabel(fake)], [29, 118, 48, 0, 1, 0, 2, 0, 129, 1]);
});

test('Label choices exclude other products and distinguish expiry dates for repeated lot codes',async()=>{
 const {labelBatches,availableCopies}=await import('../src/label-layout.ts');
 const lot={code:'001',expires:'2030-10-01',qty:2};
 const limits={a:{picks:[lot,{...lot,qty:4},{...lot,expires:'2030-12-01'}]},b:{picks:null}};
 assert.equal(labelBatches(limits,'a').length,2);
 assert.equal(availableCopies(limits,'a',lot),6);
 assert.equal(availableCopies(limits,'a',{...lot,expires:'2030-12-01'}),2);
 assert.equal(availableCopies(limits,'a',{...lot,code:'002'}),0);
 assert.equal(availableCopies(limits,'b',lot),0);
 assert.equal(availableCopies({},'a',lot),0);
 assert.equal(lot.qty,2);
});

test('Batch stickers retain the product barcode, price and complete lot and date across sizes', async () => {
  const { labelCanvas } = await import('../src/label-layout.ts');
  const text = [], bars = [];
  const ctx = {
    measureText: s => ({ width: s.length * 10 }),
    fillText: (s,x,y) => text.push({s,y}),
    fillRect(x,y,w,h) { if (this.fillStyle === 'black') bars.push({x,y,w,h}); },
  };
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  try {
    for (const f of Object.keys(formats)) {
      text.length=0; bars.length=0;
      const c = labelCanvas(f, '00003421', 'Shop', 'Tea\nතේ', 'LKR 100.00', {code:'AB-1234567890',expires:'2029-07-30',qty:1});
      const printed = text.map(t=>t.s).join(' ');
      for (const s of ['00003421','LKR 100.00','LOT AB-1234567890','EXP 2029-07-30']) assert.ok(printed.includes(s));
      assert.ok(bars.length && bars.every(b=>b.h>=60 && b.x+b.w<c.width));
      assert.ok(text.every(t=>t.y>0 && t.y<c.height));
      assert.ok(text.find(t=>t.s==='00003421').y>bars[0].y+bars[0].h);
    }
    assert.throws(()=>labelCanvas('40','001','','Tea','',{code:'X'.repeat(64),expires:'2030-01-01',qty:1}),/too long/);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});
