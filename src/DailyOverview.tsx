import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { money, rpc, message, date } from './lib';
import { useEnabled } from './Workspace';
import { Notice } from './ui';
import './daily-overview.css';

type Snapshot = {
  day: string;
  generated: string;
  sales: number;
  previous: number;
  profit: number | null;
  missing: number;
  expenses: number;
  payments: number;
  refunds: number;
  supplier_paid: number;
  orders: number;
  outstanding: number;
  refund_due: number;
  supplier_due: number;
  supplier_refund: number;
  expired: number;
  held: number;
  expiring: number;
  out: number;
  reorder: number;
  units: number;
  overdue: number;
  due_today: number;
};
function alerts(s: Snapshot) {
  const items: { title: string; value: string; path: string; urgent: boolean }[] = [];
  function add(title: string, value: string, path: string, urgent = false) {
    items.push({ title, value, path, urgent });
  }
  if (s.expired) add('Expired stock', s.expired + ' units', '/inventory/batches?status=Expired', true);
  if (s.held) add('Check returned labels', s.held + ' units', '/inventory/batches?status=Held', true);
  if (s.overdue) add('Overdue deliveries', String(s.overdue), '/orders?due=overdue', true);
  if (s.refund_due) add('Refund customers', money(s.refund_due), '/credit-book?filter=refund', true);
  if (s.missing) add('Enter missing costs', 'Profit pending', '/reports?period=today', true);
  if (s.profit !== null && s.profit < 0)
    add('Operating loss today', money(-s.profit), '/reports?period=today', true);
  if (s.out) add('Out of stock · no delivery pending', s.out + ' products', '/inventory/reorder?filter=out');
  if (s.due_today) add('Deliveries due today', String(s.due_today), '/orders?due=today');
  if (s.expiring) add('Expire within 30 days', s.expiring + ' units', '/inventory/batches?status=Due%20soon');
  if (s.reorder)
    add('Review reorders', s.reorder + ' products · ' + s.units + ' units', '/inventory/reorder');
  if (s.supplier_refund)
    add('Supplier refunds to receive', money(s.supplier_refund), '/credit-book?kind=supplier&filter=refund');
  return items;
}
export default function DailyOverview({ revision }: { revision: number }) {
  const [data, set] = useState<Snapshot | null>(null),
    [error, fail] = useState(''),
    [busy, lock] = useState(true),
    [tick, reload] = useState(0);
  useEffect(() => {
    let alive = true,
      pending = false,
      last = 0;
    async function load() {
      if (pending) return;
      pending = true;
      lock(true);
      fail('');
      try {
        const r = await rpc<Snapshot>('daily_overview');
        if (alive) {
          set(r);
          last = Date.now();
        }
      } catch (e) {
        if (alive) {
          fail(message(e));
          set(null);
        }
      } finally {
        pending = false;
        if (alive) lock(false);
      }
    }
    void load();
    function check() {
      if (!document.hidden && Date.now() - last >= 300000) void load();
    }
    const timer = window.setInterval(check, 60000);
    document.addEventListener('visibilitychange', check);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [tick, revision]);
  const profit = useEnabled('profit'),
    credit = useEnabled('credit');
  const s = data;
  const list = s ? alerts(s) : [];
  const delta = s ? s.sales - s.previous : 0;
  return (
    <section className="daily-box" aria-label="Daily business summary">
      <div className="daily-head">
        <div>
          <h2>Daily summary</h2>
          {s && (
            <small>
              {date(s.day)} · Updated{' '}
              {new Date(s.generated).toLocaleTimeString('en-GB', {
                timeZone: 'Asia/Colombo',
                hour: '2-digit',
                minute: '2-digit',
              })}{' '}
              Sri Lanka
            </small>
          )}
        </div>
        <button disabled={busy} onClick={() => reload((n) => n + 1)}>
          <RefreshCw size={15} />
          {busy ? 'Updating…' : 'Refresh'}
        </button>
      </div>
      {error && <Notice>Daily summary unavailable. {error}</Notice>}
      {s && (
        <>
          <div className="daily-cards">
            <Link to={profit ? '/reports?period=today' : '/orders'}>
              Net sales<strong>{money(s.sales)}</strong>
              <small>
                {s.orders} orders ·{' '}
                {delta === 0
                  ? 'Same as yesterday'
                  : money(Math.abs(delta)) + (delta > 0 ? ' above' : ' below') + ' yesterday'}
              </small>
            </Link>
            {profit && (
              <Link
                to="/reports?period=today"
                className={s.profit === null || s.profit < 0 ? 'daily-warning' : 'daily-profit'}
              >
                Operating profit<strong>{s.profit === null ? 'Profit pending' : money(s.profit)}</strong>
                <small>{s.profit === null ? 'Enter missing costs →' : 'After costs and expenses'}</small>
              </Link>
            )}
            <Link to="/expenses">
              Expenses<strong>{money(s.expenses)}</strong>
              <small>After reversals</small>
            </Link>
            <Link to={profit ? '/reports?period=today' : '/orders'}>
              Net receipts<strong>{money(s.payments - s.refunds)}</strong>
              <small>Customer payments less refunds</small>
            </Link>
          </div>
          <div className="daily-grid">
            <div className="panel daily-panel">
              <h3>Smart alerts · {list.length}</h3>
              {!list.length && <p>No stock, delivery, profit or refund alerts right now.</p>}
              {list.map((a) => (
                <Link key={a.title} className={'daily-row' + (a.urgent ? ' daily-urgent' : '')} to={a.path}>
                  <span>{a.title}</span>
                  <strong>{a.value}</strong>
                  <ArrowUpRight size={15} />
                </Link>
              ))}
            </div>
            <div className="panel daily-panel">
              {credit && (
                <>
                  <h3>Balances now</h3>
                  <Link className="daily-row" to="/credit-book?filter=due">
                    <span>Collect from customers</span>
                    <strong>{money(s.outstanding)}</strong>
                    <ArrowUpRight size={15} />
                  </Link>
                  <Link className="daily-row" to="/credit-book?kind=supplier&filter=due">
                    <span>Pay suppliers</span>
                    <strong>{money(s.supplier_due)}</strong>
                    <ArrowUpRight size={15} />
                  </Link>
                </>
              )}
              <h3>Money movement today</h3>
              <div className="daily-row">
                <span>Net supplier payments</span>
                <strong>{money(s.supplier_paid)}</strong>
              </div>
              <div className="daily-row">
                <span>Net movement</span>
                <strong>{money(s.payments - s.refunds - s.expenses - s.supplier_paid)}</strong>
              </div>
              <small>
                Customer receipts less refunds, expenses and net supplier payments across cash and bank.
              </small>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
