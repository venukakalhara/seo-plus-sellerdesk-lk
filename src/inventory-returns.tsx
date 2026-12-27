import { RecordPicker } from './seller-tools';
import { money, cents } from './lib';
type Line = {
  catalog_item_id: string | null;
  description: string;
  quantity: number;
  unit_price_cents: number;
};
type Product = { id: string; name: string; price_cents: number; stock_on_hand: number; track_stock: boolean };
function allowance(lines: Line[], id: string, returned: number, qty: number, total: number) {
  if (!id || !Number.isSafeInteger(qty) || qty <= 0) return 0;
  let gross = 0n,
    prior = 0n,
    value = 0n,
    units = 0n;
  for (const l of lines) {
    const n = BigInt(l.quantity),
      v = n * BigInt(l.unit_price_cents);
    gross += v;
    if (l.catalog_item_id === id) {
      value += v;
      units += n;
    } else if (l.catalog_item_id && l.catalog_item_id < id) prior += v;
  }
  if (!units || !gross) return 0;
  const divisor = gross * units;
  const share = (q: number) => ((prior * units + value * BigInt(q)) * BigInt(total) + divisor / 2n) / divisor;
  return Number(share(returned + qty) - share(returned));
}
import { useEffect, useState, type FormEvent } from 'react';
import { db, rpc, message, date, type Order } from './lib';
import { Notice } from './ui';
type Sale = { item_id: string; quantity_delta: number };
type Returned = {
  id: string;
  item_id: string;
  quantity: number;
  restockable: boolean;
  reason: string;
  created_at: string;
};
export default function StockReturnPanel({
  order,
  writable,
  saved,
}: {
  order: Order;
  writable: boolean;
  saved: () => void;
}) {
  const [sales, setSales] = useState<Sale[]>([]),
    [returns, setReturns] = useState<Returned[]>([]),
    [names, setNames] = useState<Record<string, string>>({}),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [request] = useState(() => crypto.randomUUID()),
    [item, setItem] = useState('');
  useEffect(() => {
    let alive = true;
    setLoading(true);
    async function load() {
      const [s, r, l] = await Promise.all([
        db!
          .from('stock_movements')
          .select('item_id,quantity_delta')
          .eq('order_id', order.id)
          .eq('movement_type', 'sale'),
        db!.from('stock_returns').select('*').eq('order_id', order.id).order('created_at'),
        db!
          .from('order_lines')
          .select('catalog_item_id,description,quantity,unit_price_cents')
          .eq('order_id', order.id),
      ]);
      if (!alive) return;
      if (s.error || r.error || l.error) setError(message(s.error || r.error || l.error));
      else {
        setLines(l.data);
        setSales(s.data);
        setReturns(r.data);
        setNames(
          Object.fromEntries(
            l.data.filter((x) => x.catalog_item_id).map((x) => [x.catalog_item_id, x.description]),
          ),
        );
      }
      setLoading(false);
    }
    void load();
    return () => {
      alive = false;
    };
  }, [order.id]);
  const remaining = (id: string) =>
    -(sales.find((s) => s.item_id === id)?.quantity_delta ?? 0) -
    returns.filter((r) => r.item_id === id).reduce((n, r) => n + r.quantity, 0);

  const [lines, setLines] = useState<Line[]>([]),
    [mode, choose] = useState('stock'),
    [qty, count] = useState(1),
    [replacement, pick] = useState<Product | null>(null),
    [units, amount] = useState(1),
    [override, change] = useState(''),
    [method, pay] = useState('cash');
  const exchange = mode === 'exchange',
    stock = mode === 'stock';
  const net = order.total_cents - (order.credit_cents || 0) - order.paid_cents + (order.refunded_cents || 0);
  const already = returns.filter((r) => r.item_id === item).reduce((n, r) => n + r.quantity, 0);
  const cap = Math.min(
    order.total_cents - (order.credit_cents || 0),
    allowance(lines, item, already, qty, order.total_cents),
  );
  let credit = cap;
  if (override !== '') {
    try {
      credit = cents(override);
    } catch {
      credit = -1;
    }
  }
  const available = Math.max(0, credit - Math.max(0, net)),
    price = exchange && replacement ? replacement.price_cents * units : 0;
  const difference = price - available;
  const valid =
    !!item &&
    Number.isSafeInteger(qty) &&
    qty > 0 &&
    qty <= remaining(item) &&
    (stock ||
      (credit > 0 &&
        credit <= cap &&
        (!exchange ||
          (replacement?.track_stock &&
            Number.isSafeInteger(units) &&
            units > 0 &&
            units <= 100000 &&
            price <= 10000000000))));
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!valid || busy) return;
    const f = new FormData(e.currentTarget),
      reason = String(f.get('reason')).trim(),
      restock = f.get('condition') === 'resell';
    setBusy(true);
    setError('');
    try {
      if (!reason) throw Error('Enter a reason.');
      if (stock)
        await rpc('record_stock_return', {
          p_order_id: order.id,
          p_item_id: item,
          p_quantity: qty,
          p_restockable: restock,
          p_reason: reason,
          p_request_id: request,
        });
      else
        await rpc('settle_return', {
          p_order: order.id,
          p_item: item,
          p_qty: qty,
          p_restock: restock,
          p_reason: reason,
          p_credit: credit,
          p_replace: exchange ? replacement?.id : null,
          p_units: exchange ? units : 0,
          p_price: exchange ? replacement?.price_cents : 0,
          p_method: method,
          p_expected_net: net,
          p_request: request,
        });
      saved();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }
  return (
    <details className="stock-return">
      <summary>Returns, refunds &amp; exchanges</summary>
      {error && <Notice>{error}</Notice>}
      {loading ? (
        <p>Loading returns…</p>
      ) : (
        <>
          {returns.map((r) => (
            <p key={r.id}>
              {date(r.created_at)} · {names[r.item_id]} · {r.quantity} units ·{' '}
              {r.restockable ? 'Restocked' : 'Not restocked'} · {r.reason}
            </p>
          ))}
          {!sales.length ? (
            <p>No tracked products on this bill. For financial adjustments use Credits &amp; refunds.</p>
          ) : order.cancelled_at ? (
            <p>This sale was cancelled.</p>
          ) : order.fulfilment_status !== 'delivered' ? (
            <p>Mark this order delivered before accepting returns.</p>
          ) : sales.every((s) => remaining(s.item_id) <= 0) ? (
            <p>All tracked items have been returned.</p>
          ) : (
            writable && (
              <form onSubmit={submit}>
                <fieldset disabled={busy}>
                  <label>
                    Return type
                    <select
                      value={mode}
                      onChange={(e) => {
                        choose(e.target.value);
                        change('');
                        pick(null);
                        amount(1);
                      }}
                    >
                      <option value="stock">Inventory only · no credit</option>
                      <option value="refund">Return &amp; settle</option>
                      <option value="exchange">Exchange product</option>
                    </select>
                  </label>
                  <label>
                    Product
                    <select
                      required
                      value={item}
                      onChange={(e) => {
                        setItem(e.target.value);
                        count(1);
                        change('');
                      }}
                    >
                      <option value="">Choose a product</option>
                      {sales.map((s) => (
                        <option key={s.item_id} value={s.item_id} disabled={remaining(s.item_id) <= 0}>
                          {names[s.item_id] ?? 'Product'} · {remaining(s.item_id)} returnable
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="form-grid">
                    <label>
                      Returned quantity
                      <input
                        type="number"
                        min="1"
                        max={remaining(item)}
                        step="1"
                        value={qty || ''}
                        onChange={(e) => {
                          count(Number(e.target.value));
                          change('');
                        }}
                        required
                      />
                    </label>
                    <label>
                      Condition
                      <select name="condition">
                        <option value="damaged">Damaged / do not restock</option>
                        <option value="resell">Resellable / restock</option>
                      </select>
                    </label>
                  </div>
                  {stock ? (
                    <p>Only physical inventory changes. No money or credit will be recorded.</p>
                  ) : (
                    <>
                      {item && (
                        <label>
                          Return credit · LKR
                          <input
                            inputMode="decimal"
                            value={override}
                            placeholder={(cap / 100).toFixed(2)}
                            onChange={(e) => change(e.target.value)}
                          />
                          <small>
                            Leave blank for the full discounted value of {money(cap)}. Repeated product lines
                            use their average price.
                          </small>
                        </label>
                      )}
                      {!!order.credit_cents && (
                        <Notice>
                          Previous credits total {money(order.credit_cents)}. Check the history above to avoid
                          crediting an item twice.
                        </Notice>
                      )}
                      {item && (credit <= 0 || credit > cap) && (
                        <Notice>Enter a positive credit within the limit or choose inventory only.</Notice>
                      )}
                      {exchange && (
                        <>
                          <h4>Replacement</h4>
                          <RecordPicker
                            kind="catalog_items"
                            onSelect={(p) => {
                              pick(p);
                              amount(1);
                            }}
                          />
                          {replacement && (
                            <>
                              <p>
                                {replacement.name} · {money(replacement.price_cents)} each ·{' '}
                                {replacement.stock_on_hand} in stock
                              </p>
                              {!replacement.track_stock && <Notice>Choose a stock-tracked product.</Notice>}
                              <label>
                                Replacement quantity
                                <input
                                  required
                                  type="number"
                                  min="1"
                                  step="1"
                                  max="100000"
                                  value={units || ''}
                                  onChange={(e) => amount(Number(e.target.value))}
                                />
                              </label>
                            </>
                          )}
                        </>
                      )}
                      {valid && (
                        <div className="panel padded" aria-live="polite">
                          <p>Return credit · {money(credit)}</p>
                          {net > 0 && (
                            <p>
                              Applied to unpaid bill · {money(credit - available)}
                              <br />
                              Still outstanding · {money(Math.max(0, net - credit))}
                            </p>
                          )}
                          {net < 0 && <p>Earlier refund of {money(-net)} remains separate.</p>}
                          {exchange && (
                            <p>
                              Replacement · {money(price)}
                              <br />
                              Transferred credit · {money(Math.min(price, available))}
                            </p>
                          )}
                          <strong>
                            {difference === 0
                              ? 'No money changes hands'
                              : (difference > 0 ? 'Collect ' : 'Refund ') + money(Math.abs(difference))}
                          </strong>
                          {difference !== 0 && (
                            <label>
                              Settlement method
                              <select value={method} onChange={(e) => pay(e.target.value)}>
                                <option value="cash">Cash · open drawer required</option>
                                <option value="bank_transfer">Bank transfer</option>
                              </select>
                            </label>
                          )}
                          <small>Records your settlement. No money is sent automatically.</small>
                        </div>
                      )}
                    </>
                  )}
                  <label>
                    Reason
                    <input name="reason" maxLength={180} required />
                  </label>
                  <label
                    className="checkbox"
                    key={JSON.stringify([
                      mode,
                      item,
                      qty,
                      credit,
                      replacement?.id,
                      units,
                      method,
                      difference,
                    ])}
                  >
                    <input type="checkbox" required />I inspected the goods
                    {exchange ? ' and handed over the replacement' : ''}
                    {!stock && difference !== 0 ? ' and confirmed the payment or refund' : ''}.
                  </label>
                  <button disabled={busy || !valid} className="primary">
                    {busy
                      ? 'Saving…'
                      : stock
                        ? 'Record inventory return'
                        : exchange
                          ? 'Record exchange'
                          : 'Record return & settlement'}
                  </button>
                </fieldset>
              </form>
            )
          )}
        </>
      )}
    </details>
  );
}
