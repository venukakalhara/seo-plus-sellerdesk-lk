import type { Cell, Row } from 'write-excel-file/browser';

export const sections = [
  [
    'orders',
    'Sales',
    'created_at customer_name customer_phone customer_address fulfilment_status total_cents discount_cents paid_cents credit_cents refunded_cents cancelled_at due_date note pos_details customer_id',
  ],
  ['order_lines', 'Sale items', 'order_id description quantity unit_price_cents catalog_item_id'],
  ['payments', 'Payments', 'created_at order_id amount_cents method reference'],
  ['order_credits', 'Credits', 'created_at order_id amount_cents reason'],
  ['customer_refunds', 'Refunds', 'created_at order_id amount_cents method reason'],
  ['customers', 'Customers', 'name phone address archived created_at'],
  [
    'catalog_items',
    'Inventory',
    'name sku barcode category kind price_cents average_cost_cents track_stock stock_on_hand low_stock_threshold archived created_at',
  ],
  [
    'stock_movements',
    'Stock movements',
    'created_at item_id movement_type quantity_delta balance_after unit_cost_cents reason order_id purchase_order_id',
  ],
  ['stock_returns', 'Stock returns', 'created_at order_id item_id quantity restockable reason'],
  ['expenses', 'Expenses', 'created_at category amount_cents method reason voided_at void_reason'],
  ['suppliers', 'Suppliers', 'name phone email address archived created_at'],
  ['purchase_orders', 'Purchases', 'created_at reference supplier_name status supplier_id'],
  [
    'purchase_lines',
    'Purchase items',
    'purchase_order_id item_name ordered received unit_cost_cents item_id',
  ],
  [
    'supplier_payments',
    'Supplier payments',
    'created_at purchase_order_id direction amount_cents method reason',
  ],
  [
    'supplier_returns',
    'Supplier returns',
    'created_at purchase_order_id line_id quantity amount_cents reason',
  ],
].map(([table, title, fields]) => ({ table, title, columns: [...fields.split(' '), 'id', 'shop_id'] }));

type Entry = Record<string, unknown> & { id: string; shop_id: string };
export type RecordsByTable = Record<string, Entry[]>;
export async function collect(
  shopId: string,
  read: (
    section: (typeof sections)[number],
    after: string,
  ) => Promise<{ data: Entry[] | null; count: number | null; error: unknown }>,
) {
  const records: RecordsByTable = {};
  for (const section of sections) {
    const rows: Entry[] = (records[section.table] = []);
    let remaining: number | undefined;
    let last = '';
    do {
      const { data, count, error } = await read(section, last);
      if (
        error ||
        !data ||
        count === null ||
        count < data.length ||
        (!data.length && count) ||
        (remaining !== undefined && remaining !== count)
      )
        throw Error(
          'Could not finish ' + section.title + '. Check your connection and retry when sales are quiet.',
        );
      for (const row of data) {
        if (row.shop_id !== shopId || !row.id || row.id <= last)
          throw Error('Unexpected record. Download stopped.');
        last = row.id;
        rows.push(Object.fromEntries(section.columns.map((key) => [key, row[key]])) as Entry);
      }
      remaining = count - data.length;
    } while (remaining);
  }
  return records;
}
const localTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Colombo',
  dateStyle: 'short',
  timeStyle: 'medium',
});
function cell(key: string, v: unknown): Cell {
  if (v == null) return null;
  if (key.endsWith('_cents')) {
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw Error('Invalid money amount.');
    return { type: Number, value: v / 100, format: '#,##0.00' };
  }
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  const value = key.endsWith('_at')
    ? localTime.format(new Date(String(v)))
    : typeof v === 'object'
      ? JSON.stringify(v)
      : String(v);
  return { type: String, value };
}
function header(values: string[]): Row {
  return values.map((value) => ({
    type: String,
    value,
    fontWeight: 'bold',
    backgroundColor: '#185742',
    color: '#FFFFFF',
  }));
}
export function workbook(shop: string, at: string, records: RecordsByTable) {
  const summary: Row[] = [
    header(['SellerDesk LK', 'Business export']),
    ['Shop', cell('name', shop)],
    ['Sri Lanka time', cell('created_at', at)],
    ['Currency', 'LKR'],
    ['Sales', 'Includes cancelled bills'],
    ['Expenses', 'Includes voided entries'],
    header(['Worksheet', 'Records']),
  ];
  const sheets = sections.map(({ table, title, columns }) => {
    const rows = records[table];
    if (rows.length > 1048575) throw Error('Too many rows for Excel. Choose JSON instead.');
    summary.push([title, rows.length]);
    const keys = columns.filter((k) => k !== 'shop_id');
    const labels = keys.map((k) =>
      k
        .replace(/_cents$/, ' (LKR)')
        .replaceAll('_', ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .replace(/\b(Id|Sku)\b/g, (m) => m.toUpperCase()),
    );
    return {
      sheet: title,
      stickyRowsCount: 1,
      autoFilter: rows.length
        ? { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: keys.length } }
        : undefined,
      columns: keys.map((k, i) => ({
        width: k.endsWith('id')
          ? 40
          : Math.max(labels[i].length + 6, /name|address|description|reason|note/.test(k) ? 32 : 23),
      })),
      data: [header(labels), ...rows.map((row) => keys.map((k) => cell(k, row[k])))],
    };
  });
  return [{ sheet: 'Overview', columns: [{ width: 26 }, { width: 42 }], data: summary }, ...sheets];
}
