import { joinNames, productNames, printedName } from '../src/product-names.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { saleBill, columns } from '../src/bill-layout.ts';

const doc = {
  shop_name: 'Market',
  logo_data_url: 'sample',
  order: {
    id: '12345678',
    created_at: '2026-12-26T20:00:00Z',
    customer_name: 'Buyer',
    total_cents: 73500,
    discount_cents: 1500,
    paid_cents: 73500,
  },
  lines: [
    { description: 'Eggs', quantity: 10, unit_price_cents: 4900 },
    { description: 'Tea', quantity: 1, unit_price_cents: 26000 },
  ],
};
test('One saved product prints in three languages without changing quantity or price', () => {
  const description = joinNames(' White sugar ', ' සුදු සීනි ');
  assert.deepEqual(productNames(description), { en: 'White sugar', si: 'සුදු සීනි' });
  for (const [language, expected] of [
    ['en', 'White sugar'],
    ['si', 'සුදු සීනි'],
    ['both', 'White sugar / සුදු සීනි'],
  ]) {
    const ticket = saleBill({ ...doc, lines: [{ ...doc.lines[0], description }] }, {}, language);
    const items = ticket.rows.filter((row) => row.style === 'item');
    assert.equal(items.length, 1);
    assert.equal(items[0].text, '1. ' + expected);
    assert.deepEqual(items[0].cells, ['10', '49.00', '490.00']);
    for (const single of ['Tea', 'තේ', 'Tea - තේ']) assert.equal(printedName(single, language), single);
  }
});
test('Product name limits never silently truncate a saved translation', () => {
  assert.equal(joinNames('A'.repeat(195), 'තේ').length, 200);
  assert.throws(() => joinNames('A'.repeat(196), 'තේ'));
  assert.throws(() => joinNames(' ', ''));
  assert.equal(joinNames('', 'තේ'), 'තේ');
  assert.equal(joinNames('Tea', 'Tea'), 'Tea');
});
test('Branded receipt separates change from debt and aligns prices on rolls and A4', () => {
  const { logo, rows } = saleBill(
    doc,
    { payment: 'Cash', cashGiven: 'LKR 1,000.00', cashChange: 'LKR 265.00' },
    'en',
  );
  assert.deepEqual(
    rows.slice(-2).map((r) => r.text),
    ['SEO PLUS eSolution · 0779713652', 'Developed by Venuka Kalhara'],
  );
  assert.equal(logo, 'sample');
  const find = (text) => rows.find((r) => r.text === text)?.cells?.[0];
  assert.equal(find('Date'), '27/12/2026 01:30:00');
  assert.equal(find('Subtotal'), '750.00');
  assert.equal(find('Change'), '265.00');
  assert.equal(find('Grand total'), 'Rs. 735.00');
  assert.equal(find('Balance due'), undefined);
  assert.ok(rows.some((r) => r.style === 'box' && r.text.includes('15.00')));
  const item = rows.find((r) => r.style === 'item');
  for (const size of ['58', '80', 'A4']) {
    const layout = columns(item, size);
    assert.equal(layout.split, size !== 'A4');
    assert.deepEqual(layout.cells.slice(-3), ['10', '49.00', '490.00']);
    assert.equal(
      layout.widths.reduce((a, b) => a + b),
      100,
    );
  }
});
test('Partial payments, refunds and cancelled orders retain distinct balances', () => {
  const bill = (changes) => saleBill({ ...doc, order: { ...doc.order, ...changes } }, {}, 'en').rows;
  assert.ok(bill({ paid_cents: 23500 }).some((r) => r.text === 'Balance due' && r.cells[0] === '500.00'));
  assert.ok(
    bill({ credit_cents: 2500, refunded_cents: 1000 }).some(
      (r) => r.text === 'Refund due' && r.cells[0] === '15.00',
    ),
  );
  assert.ok(
    !bill({ cancelled_at: '2026-12-27', paid_cents: 0 }).some((r) =>
      ['Balance due', 'PAID IN FULL'].includes(r.text),
    ),
  );
  assert.ok(!bill({ discount_cents: 0 }).some((r) => r.style === 'box'));
  assert.ok(saleBill(doc, {}, 'si').rows.some((r) => r.text === 'මුළු මුදල'));
});
