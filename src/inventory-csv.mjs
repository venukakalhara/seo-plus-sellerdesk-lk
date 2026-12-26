export function inventoryCsv(rows) {
  const columns = [
    'name',
    'sku',
    'barcode',
    'category',
    'stock_on_hand',
    'low_stock_threshold',
    'average_cost_cents',
    'archived',
  ];
  const cell = (value) => {
    let s = String(value ?? '');
    if (/^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return (
    '\uFEFF' +
    [columns, ...rows.map((row) => columns.map((k) => row[k]))]
      .map((row) => row.map(cell).join(','))
      .join('\r\n')
  );
}
export function downloadCsv(rows) {
  const url = URL.createObjectURL(new Blob([inventoryCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'inventory.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function reportCsv(report, from, to) {
  const values = [
    ['Period from', from],
    ['Period through', to],
    ['Currency', 'LKR'],
    ['Amounts', 'Integer cents'],
    ['Sales after discounts', report.sales],
    ['Discounts', report.discounts],
    ['Credits', report.credits],
    ['Net sales activity', report.sales - report.credits],
    ['Customer payments', report.payments],
    ['Refunds paid', report.refunds],
    ['Net expenses', report.expenses],
    ['Net supplier payments', report.supplier_payments],
    ['Net money flow', report.payments - report.refunds - report.expenses - report.supplier_payments],
    ['Outstanding now', report.outstanding_now],
    ['Refunds due now', report.refunds_due_now],
    [],
    ['Day', 'Orders', 'Sales cents', 'Discount cents'],
    ...report.daily.map((d) => [d.day, d.orders, d.sales_cents, d.discount_cents]),
  ];
  if (report.products) {
    const cost = report.products.reduce((sum, p) => sum + p.cost, 0),
      missing = report.cost_entries.filter((c) => c.cost === null).length;
    const net = report.sales - report.credits;
    const safe = (s) => (/^[\s]*[=+@-]|^[\t\r\n]/.test(s) ? String.fromCharCode(39) + s : s);
    values.push(
      [],
      ['Missing unit costs', missing],
      ['Known cost of sales', cost],
      ['Gross profit', missing ? 'Pending' : net - cost],
      ['Operating profit before tax', missing ? 'Pending' : net - cost - report.expenses],
      [],
      ['Day', 'Net sales', 'Cost of sales', 'Expenses', 'Operating profit'],
      ...report.profit_days.map((d) => [
        d.day,
        d.sales,
        d.missing ? 'Pending' : d.cost,
        d.expenses,
        d.missing ? 'Pending' : d.sales - d.cost - d.expenses,
      ]),
      [],
      ['Product', 'Net units', 'Net sales', 'Cost', 'Gross profit'],
      ...report.products.map((p) => [
        safe(p.name),
        p.qty,
        p.sales,
        p.missing ? 'Pending' : p.cost,
        p.missing ? 'Pending' : p.sales - p.cost,
      ]),
      [],
      ['Expense category', 'Amount'],
      ...report.spending.map((s) => [safe(s.category), s.amount]),
    );
  }
  return (
    '\uFEFF' +
    values.map((row) => row.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(',')).join('\r\n')
  );
}
export function downloadReport(report, from, to) {
  const url = URL.createObjectURL(
    new Blob([reportCsv(report, from, to)], { type: 'text/csv;charset=utf-8' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'business-report.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
