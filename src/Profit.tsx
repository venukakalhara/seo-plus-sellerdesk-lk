import { useLocation } from 'react-router-dom';
import { downloadReport } from './inventory-csv.mjs';
import { useEffect, useState, type FormEvent } from 'react';
import { money, cents, date, rpc, message, today } from './lib';
import { Loading, Notice, Pagination } from './ui';
import './profit.css';

type Activity = { sales: number; cost: number; missing: number };
type Entry = {
  id: string;
  description: string;
  order_id: string;
  created_at: string;
  quantity: number;
  cost: number | null;
};
export type ProfitData = {
  products: (Activity & { name: string; qty: number; product: string })[];
  profit_days: (Activity & { day: string; expenses: number })[];
  spending: { category: string; amount: number }[];
  cost_entries: Entry[];
  sales: number;
  credits: number;
  expenses: number;
};
export function Presets({ select }: { select: (from: string, to: string) => void }) {
  const end = today(),
    monday = new Date(end + 'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return (
    <div className="profit-presets">
      {[
        ['Today', end],
        ['This week', monday.toISOString().slice(0, 10)],
        ['This month', end.slice(0, 7) + '-01'],
        ['This year', end.slice(0, 4) + '-01-01'],
      ].map(([label, from]) => (
        <button key={label} type="button" onClick={() => select(from, end)}>
          {label}
        </button>
      ))}
    </div>
  );
}
function CostForm({ entry: e, saved }: { entry: Entry; saved: () => void }) {
  const [busy, lock] = useState(false),
    [error, fail] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('cost');
    try {
      const cost = cents(String(value));
      if (cost === 0 && !confirm('Confirm this item had no direct cost?')) return;
      lock(true);
      await rpc('record_line_cost', { p_line: e.id, p_unit: cost, p_previous: e.cost });
      saved();
    } catch (err) {
      fail(message(err));
      lock(false);
    }
  }
  return (
    <form className="cost-entry" onSubmit={submit}>
      <div>
        <strong>{e.description}</strong>
        <small>
          #{e.order_id.slice(0, 8).toUpperCase()} · {date(e.created_at)} · Qty {e.quantity}
        </small>
      </div>
      <label>
        Cost per unit · LKR
        <input
          required
          name="cost"
          min="0"
          max="100000000"
          step=".01"
          type="number"
          placeholder="Unknown"
          defaultValue={e.cost === null ? '' : (e.cost / 100).toFixed(2)}
        />
      </label>
      <button disabled={busy}>{e.cost === null ? 'Save cost' : 'Update cost'}</button>
      {error && <Notice>{error}</Notice>}
    </form>
  );
}
const value = (n: number | null) => (n === null ? 'Pending' : money(n));
const margin = (n: number | null, sales: number) =>
  n === null || sales <= 0 ? '—' : ((n * 100) / sales).toFixed(1) + '%';
export function Profit({
  data: r,
  refresh,
  period,
}: {
  data: ProfitData;
  refresh: () => void;
  period: string;
}) {
  const [page, setPage] = useState(0),
    [costPage, setCostPage] = useState(0),
    [search, setSearch] = useState('');
  const sales = r.sales - r.credits,
    missing = r.cost_entries.filter((c) => c.cost === null).length;
  const cost = r.products.reduce((n, p) => n + p.cost, 0);
  const gross = missing ? null : sales - cost,
    net = gross === null ? null : gross - r.expenses;
  const products = r.products.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="profit-view">
      <section className="profit-summary">
        <div>
          <span>{net !== null && net < 0 ? 'Operating loss' : 'Operating profit'}</span>
          <h2>{value(net)}</h2>
          <small>{period} · Before tax</small>
        </div>
        <div>
          <span>Net sales</span>
          <strong>{money(sales)}</strong>
          <small>After discounts and credits</small>
        </div>
        <div>
          <span>{missing ? 'Known cost of sales' : 'Cost of sales'}</span>
          <strong>{money(cost)}</strong>
          <small>After restocking</small>
        </div>
        <div>
          <span>Gross profit</span>
          <strong>{value(gross)}</strong>
          <small>Gross margin {margin(gross, sales)}</small>
        </div>
        <div>
          <span>Expenses</span>
          <strong>{money(r.expenses)}</strong>
          <small>After reversals</small>
        </div>
        <div>
          <span>Operating margin</span>
          <strong>{margin(net, sales)}</strong>
          <small>Profit ÷ net sales</small>
        </div>
      </section>
      {missing > 0 && (
        <Notice>
          Profit is pending for {missing} sale {missing === 1 ? 'line' : 'lines'} without a recorded cost.
          Enter the original unit costs below.
        </Notice>
      )}
      {!!r.cost_entries.length && (
        <details className="panel padded" open={missing > 0}>
          <summary>Historical costs · {missing} missing</summary>
          <p className="muted">
            Use the cost at the time of sale. Enter zero only for items with no direct cost. These changes
            affect reports for the original sale and related returns. Stock and customer bills stay unchanged.
          </p>
          {r.cost_entries.slice(costPage * 20, costPage * 20 + 20).map((e) => (
            <CostForm key={e.id} entry={e} saved={refresh} />
          ))}
          <Pagination page={costPage} count={r.cost_entries.length} setPage={setCostPage} />
        </details>
      )}
      <details className="panel padded">
        <summary>How profit is calculated</summary>
        <p>
          Operating profit = net sales − cost of sales − recorded operating expenses. Sales count when billed,
          even if unpaid. Credits reduce sales when issued. Cash refunds and supplier payments affect cash
          flow only.
        </p>
        <p>
          Tracked products use the unit cost saved at sale. Restocked returns and cancellations reverse cost
          on their recorded date. Damaged returns retain their cost. Order discounts and credits are shared by
          line value, so individual product margins after credits are estimates.
        </p>
        <p>
          Record rent, wages and other operating costs in Expenses. Stock purchases are counted through cost
          of sales. Separate stock losses and unrecorded overheads are excluded.
        </p>
      </details>
      <section className="panel padded">
        <h2>Daily profit &amp; loss</h2>
        {!r.profit_days.length ? (
          <p>No sales, returns or expenses for these dates.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Net sales</th>
                  <th>Cost of sales</th>
                  <th>Expenses</th>
                  <th>Operating profit</th>
                </tr>
              </thead>
              <tbody>
                {r.profit_days.map((d) => (
                  <tr key={d.day}>
                    <td>{d.day}</td>
                    <td>{money(d.sales)}</td>
                    <td>{value(d.missing ? null : d.cost)}</td>
                    <td>{money(d.expenses)}</td>
                    <td>
                      <strong>{value(d.missing ? null : d.sales - d.cost - d.expenses)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="panel padded">
        <div className="section-heading">
          <h2>Product profitability</h2>
          <input
            type="search"
            aria-label="Find product"
            placeholder="Search sold items"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </div>
        {!products.length ? (
          <p>No matching products.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Net units</th>
                  <th>Net sales</th>
                  <th>Cost</th>
                  <th>Gross profit</th>
                  <th>Margin</th>
                </tr>
              </thead>
              <tbody>
                {products.slice(page * 20, page * 20 + 20).map((p) => {
                  const gp = p.missing ? null : p.sales - p.cost;
                  return (
                    <tr key={p.product}>
                      <td>{p.name}</td>
                      <td>{p.qty}</td>
                      <td>{money(p.sales)}</td>
                      <td>{value(p.missing ? null : p.cost)}</td>
                      <td>{value(gp)}</td>
                      <td>{margin(gp, p.sales)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} count={products.length} setPage={setPage} />
      </section>
      {!!r.spending.length && (
        <section className="panel padded">
          <h2>Expenses by category</h2>
          {r.spending.map((s) => (
            <p className="expense-row" key={s.category}>
              {s.category}
              <strong>{money(s.amount)}</strong>
            </p>
          ))}
        </section>
      )}
      <h2>Sales &amp; cash flow</h2>
    </div>
  );
}

type Report = ProfitData & {
  sales: number;
  discounts: number;
  orders: number;
  credits: number;
  payments: number;
  refunds: number;
  expenses: number;
  supplier_payments: number;
  outstanding_now: number;
  refunds_due_now: number;
  daily: { day: string; orders: number; sales_cents: number; discount_cents: number }[];
};
export default function Reports() {
  const daily = new URLSearchParams(useLocation().search).get('period') === 'today';
  const [from, setFrom] = useState(daily ? today() : today().slice(0, 7) + '-01'),
    [to, setTo] = useState(today()),
    [range, setRange] = useState({ from, to }),
    [report, setReport] = useState<Report | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setReport(null);
    setError('');
    void rpc<Report>('profit_report', { p_from: range.from, p_to: range.to })
      .then((r) => {
        if (alive) {
          setReport(r);
          setError('');
        }
      })
      .catch((e) => {
        if (alive) setError(message(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [range]);
  return (
    <main className="content">
      <h1>Business reports</h1>
      <p className="muted">
        Sri Lanka dates · Choose up to 366 days. Profit uses sales and costs recorded for this period.
      </p>
      <Presets
        select={(from, to) => {
          setFrom(from);
          setTo(to);
          setRange({ from, to });
        }}
      />
      <form
        className="report-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setRange({ from, to });
        }}
      >
        <label>
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
        </label>
        <label>
          Through
          <input type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} required />
        </label>
        <button className="primary">View report</button>
      </form>
      {error && <Notice>{error}</Notice>}
      {loading ? (
        <Loading />
      ) : (
        report && (
          <>
            <button onClick={() => downloadReport(report, range.from, range.to)}>Export report CSV</button>
            <Profit
              data={report}
              period={range.from + ' – ' + range.to}
              refresh={() => setRange({ ...range })}
            />
            <div className="metrics report-metrics">
              {[
                ['Sales after discounts', report.sales],
                ['Discounts given', report.discounts],
                ['Credits / cancellations', report.credits],
                ['Net sales activity', report.sales - report.credits],
                ['Customer payments', report.payments],
                ['Customer refunds', report.refunds],
                ['Expenses less reversals', report.expenses],
                ['Net supplier payments', report.supplier_payments],
                [
                  'Net recorded money flow',
                  report.payments - report.refunds - report.expenses - report.supplier_payments,
                ],
                ['Customers owe now', report.outstanding_now],
                ['Refunds owed now', report.refunds_due_now],
              ].map(([label, value]) => (
                <div className="metric" key={String(label)}>
                  <span>{label}</span>
                  <strong>{money(Number(value))}</strong>
                </div>
              ))}
            </div>
            <p className="muted">
              Money flow includes cash and bank transfers; owner deposits/withdrawals are excluded. “Now”
              balances are all-time current balances. Credits for earlier orders may make this period's net
              sales negative.
            </p>
            <section className="panel padded">
              <h2>Daily orders · {report.orders} total</h2>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Orders</th>
                      <th>Sales after discounts</th>
                      <th>Discounts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.daily.map((d) => (
                      <tr key={d.day}>
                        <td>{d.day}</td>
                        <td>{d.orders}</td>
                        <td>{money(d.sales_cents)}</td>
                        <td>{money(d.discount_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )
      )}
    </main>
  );
}
