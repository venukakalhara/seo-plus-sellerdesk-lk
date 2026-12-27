import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, sections, workbook } from '../src/business-export.ts';
const sample = {
  id: '1',
  shop_id: 's',
  name: '=1+2',
  barcode: '00042',
  price_cents: 54321,
  created_at: '2026-12-01T20:30:00Z',
  request_payload: 'private',
};
test('Shop export follows capped pages, whitelists fields, and preserves numeric and text formats', async () => {
  const records = await collect('s', async ({ table }, after) =>
    table === 'catalog_items'
      ? { data: [after ? { ...sample, id: '2' } : sample], count: after ? 1 : 2 }
      : { data: [], count: 0 },
  );
  assert.equal(records.catalog_items.length, 2);
  assert.equal(records.catalog_items[0].request_payload, undefined);
  assert.equal(records.catalog_items[0].price_cents, 54321);
  const sheets = workbook('Shop', sample.created_at, records);
  assert.equal(sheets.length, sections.length + 1);
  const { default: write } = await import('write-excel-file/node');
  const file = await write(sheets).toBuffer();
  assert.equal(file.subarray(0, 2).toString(), 'PK');
  const row = sheets.find((s) => s.sheet === 'Inventory').data[1];
  assert.deepEqual(row[0], { type: String, value: '=1+2' });
  assert.equal(row[2].value, '00042');
  assert.equal(row[5].value, 543.21);
  assert.ok(row.some((cell) => cell?.value === '2026-12-02 02:00:00'));
});
test('No partial, duplicated or cross-shop exports', async () => {
  for (const page of [
    { count: 1, data: [] },
    { count: 0, data: [], error: 'denied' },
    { count: null, data: [] },
    { count: 1, data: [{ ...sample, shop_id: 'b' }] },
    { count: 2, data: [sample, sample] },
  ]) {
    await assert.rejects(collect('s', async () => page));
  }
  await assert.rejects(
    collect('s', async (_, after) => (after ? { count: 0, data: [] } : { count: 2, data: [sample] })),
  );
});
