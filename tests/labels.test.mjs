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
