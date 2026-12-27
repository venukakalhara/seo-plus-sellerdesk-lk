import { useState, useEffect, type FormEvent } from 'react';
import { Link, NavLink, Navigate, useParams, useSearchParams } from 'react-router-dom';
import {
  LayoutDashboard,
  Inbox,
  Store,
  SlidersHorizontal,
  CalendarClock,
  ReceiptText,
  ChartColumn,
  History,
  Settings,
  Plus,
  ArrowUpRight,
  Download,
  RefreshCw,
  ChevronRight,
} from 'lucide-react';
import {
  db,
  access,
  date,
  money,
  cents,
  message,
  rpc,
  today,
  type Shop,
  type SubscriptionPayment,
} from './lib';
import { Loading, Notice, Modal, Pagination, Empty, Status } from './ui';
import { ConfigurePos, featuresFor, ToolList } from './BusinessPos';
import { SellerRequests, type SellerRequest } from './SellerRequests';
import './admin.css';

const sections = [
  {
    id: '',
    label: 'Overview',
    icon: LayoutDashboard,
    description: 'Review requests, upcoming renewals and subscription income.',
  },
  {
    id: 'requests',
    label: 'Sign-up requests',
    icon: Inbox,
    description: 'Review seller applications and check previous decisions.',
  },
  {
    id: 'sellers',
    label: 'Sellers',
    icon: Store,
    description: 'Find a shop, manage access or review its payments.',
  },
  {
    id: 'pos',
    label: 'POS customization',
    icon: SlidersHorizontal,
    description: 'Choose a business type and adjust the tools available to each seller.',
  },
  {
    id: 'subscriptions',
    label: 'Subscriptions',
    icon: CalendarClock,
    description: 'Check expiry dates, find accounts due for renewal and record payments.',
  },
  {
    id: 'payments',
    label: 'Payments',
    icon: ReceiptText,
    description: 'Look up confirmed subscription payments and their bank references.',
  },
  {
    id: 'reports',
    label: 'Revenue reports',
    icon: ChartColumn,
    description: 'Explore recorded subscription income by month in Sri Lanka time.',
  },
  {
    id: 'activity',
    label: 'Activity log',
    icon: History,
    description: 'Review recorded invitations, renewals, access changes and plan updates.',
  },
  {
    id: 'settings',
    label: 'Plan settings',
    icon: Settings,
    description: 'Manage pricing for new sellers and payment instructions.',
  },
];
const route = (key: string) => (key ? '/admin/' + key : '/admin');
export function AdminNav() {
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    let alive = true;
    const update = async () => {
      if (document.hidden) return;
      const { count, error } = await db!
        .from('seller_requests')
        .select('id', { count: 'exact' })
        .limit(1)
        .eq('status', 'pending');
      if (alive && !error) setWaiting(count ?? 0);
    };
    void update();
    const timer = setInterval(update, 30000);
    window.addEventListener('focus', update);
    window.addEventListener('requests-changed', update);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('focus', update);
      window.removeEventListener('requests-changed', update);
    };
  }, []);
  return (
    <>
      {sections.map(({ id, label, icon: Icon }) => (
        <NavLink end to={route(id)} key={id}>
          <Icon size={18} />
          {label}
          {id === 'requests' && waiting > 0 && <span className="admin-count">{waiting}</span>}
        </NavLink>
      ))}
    </>
  );
}
export function Admin() {
  const { section = '' } = useParams();
  const current = sections.find((s) => s.id === section);
  if (!current) return <Navigate to="/admin" replace />;
  return <AdminSection key={section} current={current} />;
}
function AdminSection({ current }: { current: (typeof sections)[number] }) {
  const section = current.id;
  const [invite, setInvite] = useState<true | SellerRequest | null>(null);
  const [renew, setRenew] = useState<Shop | null>(null);
  const [customize, setCustomize] = useState<Shop | null>(null);
  const [notice, setNotice] = useState('');
  const [rev, refresh] = useState(0);
  function saved(text: string) {
    setNotice(text);
    setInvite(null);
    setRenew(null);
    setCustomize(null);
    refresh((n) => n + 1);
    window.dispatchEvent(new Event('requests-changed'));
  }
  return (
    <main className="content platform">
      <div className="page-heading">
        <div>
          <span className="eyebrow">SEO PLUS · PLATFORM ADMIN</span>
          <h1>{current.label}</h1>
          <p className="muted">{current.description}</p>
        </div>
        {['', 'requests', 'sellers'].includes(section) ? (
          <button className="primary" onClick={() => setInvite(true)}>
            <Plus size={18} />
            Invite seller
          </button>
        ) : (
          section !== 'settings' && (
            <button onClick={() => refresh((n) => n + 1)}>
              <RefreshCw size={16} />
              Refresh
            </button>
          )
        )}
      </div>
      {notice && <Notice good>{notice}</Notice>}
      {!section && <Overview key={rev} />}
      {section === 'requests' && <SellerRequests key={rev} review={setInvite} />}
      {['sellers', 'subscriptions', 'pos'].includes(section) && (
        <ShopList mode={section} rev={rev} customize={setCustomize} renew={setRenew} saved={saved} />
      )}
      {section === 'settings' && <PlanSettings key={rev} saved={saved} />}
      {['payments', 'reports'].includes(section) && <Receipts report={section === 'reports'} rev={rev} />}
      {section === 'activity' && <Audit rev={rev} />}
      {customize && (
        <ConfigurePos
          shop={customize}
          close={() => setCustomize(null)}
          saved={() => saved('POS settings saved. Reopen the seller dashboard to see the changes.')}
        />
      )}
      {invite && (
        <Invite
          request={invite === true ? undefined : invite}
          close={() => setInvite(null)}
          saved={() => saved('Seller invitation processed. Confirm payment before activation.')}
        />
      )}
      {renew && (
        <Renew
          shop={renew}
          close={() => setRenew(null)}
          saved={() => saved('Subscription payment recorded and access extended.')}
        />
      )}
    </main>
  );
}
type Summary = { shops: number; active: number; expired: number; upcoming: number; received_cents: number };
type PaymentRow = SubscriptionPayment & { shop_id: string; shops: Pick<Shop, 'name' | 'reference'> | null };
const receiptColumns = 'id,shop_id,created_at,reference,months,amount_cents,paid_until,shops(name,reference)';
function Overview() {
  const [data, setData] = useState<{ stats: Summary; pending: number; due: Shop[]; latest: PaymentRow[] }>();
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    async function load() {
      if (document.hidden) return;
      try {
        const [stats, pending, due, latest] = await Promise.all([
          rpc<Summary>('admin_summary'),
          db!.from('seller_requests').select('id', { count: 'exact' }).limit(1).eq('status', 'pending'),
          db!
            .from('shops')
            .select('*')
            .eq('suspended', false)
            .gt('paid_until', new Date().toISOString())
            .lte('paid_until', week())
            .order('paid_until')
            .limit(5),
          db!
            .from('subscription_payments')
            .select(receiptColumns)
            .order('created_at', { ascending: false })
            .limit(5),
        ]);
        if (!alive) return;
        if (pending.error || due.error || latest.error) throw pending.error || due.error || latest.error;
        setData({
          stats,
          pending: pending.count ?? 0,
          due: due.data,
          latest: latest.data as unknown as PaymentRow[],
        });
        setError('');
      } catch (e) {
        if (alive) setError(message(e));
      }
    }
    void load();
    const timer = setInterval(load, 30000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  if (error) return <Notice>{error}</Notice>;
  if (!data) return <Loading />;
  const { stats, pending, due, latest } = data;
  return (
    <>
      <div className="metrics">
        {[
          [
            'Sellers',
            stats.shops,
            stats.active + ' active · ' + (stats.shops - stats.active - stats.expired) + ' suspended',
            'sellers',
          ],
          ['Pending requests', pending, 'Review sign-ups', 'requests'],
          ['Renewing soon', stats.upcoming, 'Within 7 days', 'subscriptions?status=soon'],
          ['Subscription income', money(stats.received_cents), 'All time · LKR', 'reports?period=all'],
        ].map(([label, value, note, path]) => (
          <Link key={label} to={route(String(path))} className="metric">
            <span>
              {label}
              <ArrowUpRight size={16} />
            </span>
            <strong>{value}</strong>
            <small>{note}</small>
          </Link>
        ))}
      </div>
      <div className="adm-alerts">
        {[
          ['Not active', stats.expired, 'subscriptions?status=expired'],
          ['Active subscriptions', stats.active, 'subscriptions?status=active'],
          ['Suspended', stats.shops - stats.active - stats.expired, 'sellers?status=suspended'],
        ].map(([label, n, path]) => (
          <Link key={label} to={route(String(path))}>
            {label} <b>{n}</b>
            <ChevronRight size={15} />
          </Link>
        ))}
      </div>
      <div className="admin-bottom">
        <section className="panel">
          <div className="section-heading">
            <h2>Due in the next 7 days</h2>
            <Link to="/admin/subscriptions?status=soon">View all</Link>
          </div>
          {due.map((shop) => (
            <Link
              className="payment-row"
              key={shop.id}
              to={'/admin/subscriptions?q=' + encodeURIComponent(shop.reference)}
            >
              <span>
                {shop.name}
                <small>{shop.reference}</small>
              </span>
              <strong>{date(shop.paid_until)}</strong>
            </Link>
          ))}
          {!due.length && <p className="padded muted">No upcoming renewals this week.</p>}
        </section>
        <section className="panel">
          <div className="section-heading">
            <h2>Latest payments</h2>
            <Link to="/admin/payments">View all</Link>
          </div>
          {latest.map((p) => (
            <Link className="payment-row" key={p.id} to={'/admin/payments?shop=' + p.shop_id}>
              <span>
                {p.shops?.name || p.reference}
                <small>
                  {date(p.created_at)} · {p.reference}
                </small>
              </span>
              <strong>{money(p.amount_cents)}</strong>
            </Link>
          ))}
          {!latest.length && <p className="padded muted">No subscription payments recorded.</p>}
        </section>
      </div>
    </>
  );
}
function week() {
  return new Date(Date.now() + 7 * 86400000).toISOString();
}
const states: Record<string, string> = {
  all: 'All accounts',
  active: 'Active',
  soon: 'Due in 7 days',
  expired: 'Expired or not activated',
  new: 'Not activated',
  suspended: 'Suspended',
};
function ShopList({
  mode,
  rev,
  customize,
  renew,
  saved,
}: {
  mode: string;
  rev: number;
  customize: (shop: Shop) => void;
  renew: (shop: Shop) => void;
  saved: (text: string) => void;
}) {
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(0),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const [shops, setShops] = useState<Shop[]>([]),
    [count, setCount] = useState(0),
    [error, setError] = useState('');
  const status = params.get('status') || 'all',
    q = params.get('q') || '';
  function filters(term: string, state: string) {
    setPage(0);
    setParams({ q: term, status: state }, { replace: true });
  }
  useEffect(() => {
    let alive = true;
    async function load() {
      setLoading(true);
      setError('');
      let request = db!.from('shops').select('*', { count: 'exact' });
      const term = q.replace(/[^\p{L}\p{M}\p{N} @.+-]/gu, '').trim();
      if (q && !term) {
        setError('Enter a name, email, shop reference or business type.');
        setLoading(false);
        return;
      }
      if (term)
        request = request.or(
          ['name', 'reference', 'email', 'pos_type'].map((k) => k + '.ilike.%' + term + '%').join(','),
        );
      const now = new Date().toISOString();
      if (status !== 'all') request = request.eq('suspended', status === 'suspended');
      if (status === 'active' || status === 'soon') request = request.gt('paid_until', now);
      if (status === 'soon') request = request.lte('paid_until', week());
      if (status === 'expired') request = request.or('paid_until.is.null,paid_until.lte.' + now);
      if (status === 'new') request = request.is('paid_until', null);
      const r = await request
        .order(mode === 'subscriptions' ? 'paid_until' : 'created_at', {
          ascending: mode === 'subscriptions',
          nullsFirst: false,
        })
        .order('id')
        .range(20 * page, 20 * page + 19);
      if (!alive) return;
      if (r.error) {
        setError(r.error.message);
        setShops([]);
      } else if (page && !r.data.length) {
        setPage(0);
        return;
      } else {
        setShops(r.data);
        setCount(r.count ?? 0);
      }
      setLoading(false);
    }
    void load();
    return () => {
      alive = false;
    };
  }, [rev, page, status, q, mode]);
  async function toggle(shop: Shop) {
    if (
      !window.confirm(
        (shop.suspended ? 'Restore access for ' : 'Suspend ') +
          shop.name +
          '? ' +
          (shop.suspended ? 'Subscription expiry still applies.' : 'This blocks access to business records.'),
      )
    )
      return;
    setBusy(true);
    try {
      await rpc('set_shop_suspended', { p_shop_id: shop.id, p_suspended: !shop.suspended });
      saved('Shop access updated.');
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{loading ? 'Loading…' : count + ' sellers'}</h2>
        <form
          key={q}
          className="adm-filters"
          onSubmit={(e) => {
            e.preventDefault();
            filters(String(new FormData(e.currentTarget).get('term')).trim(), status);
          }}
        >
          <input
            name="term"
            type="search"
            placeholder="Shop, email, reference or POS"
            aria-label="Find seller"
            defaultValue={q}
            maxLength={120}
          />
          <select
            aria-label="Filter access"
            value={status}
            onChange={(e) =>
              filters(String(new FormData(e.currentTarget.form!).get('term')).trim(), e.target.value)
            }
          >
            {Object.entries(states).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <button>Search</button>
          {(q || status !== 'all') && (
            <button type="button" onClick={() => filters('', 'all')}>
              Clear
            </button>
          )}
        </form>
      </div>
      {error && <Notice>{error}</Notice>}
      {loading ? (
        <Loading />
      ) : (
        !error &&
        (!shops.length ? (
          <Empty title="No sellers found">Try a different search or filter.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Shop</th>
                  <th>Access</th>
                  <th>{mode === 'pos' ? 'Enabled tools' : 'Paid through'}</th>
                  <th>{mode === 'pos' ? 'POS type' : 'Plan / 30 days'}</th>
                  <th>Manage</th>
                </tr>
              </thead>
              <tbody>
                {shops.map((shop) => (
                  <tr key={shop.id}>
                    <td>
                      <strong>{shop.name}</strong>
                      <small>{shop.email}</small>
                      <small>
                        {shop.reference} · {shop.pos_type || 'General'}
                      </small>
                    </td>
                    <td>
                      <Status value={access(shop)} />
                    </td>
                    {mode === 'pos' ? (
                      <>
                        <td className="adm-wrap">
                          <b>{(shop.enabled_tools?.length??0)+(shop.cashier_limit?1:0)} / 6 owner tools enabled</b>
                          <small>{shop.cashier_limit?'Cashier limit · '+shop.cashier_limit:'Employees locked'}</small>
                          <small>{featuresFor(shop).length} POS options</small>
                          <small>
                            <ToolList shop={shop} />
                          </small>
                        </td>
                        <td>{shop.pos_type}</td>
                      </>
                    ) : (
                      <>
                        <td>
                          {date(shop.paid_until)}
                          {shop.paid_until && access(shop) === 'Active' && (
                            <small>
                              {Math.ceil((Date.parse(shop.paid_until) - Date.now()) / 86400000)} days left
                            </small>
                          )}
                        </td>
                        <td>{money(shop.monthly_fee_cents)}</td>
                      </>
                    )}
                    <td>
                      <div className="table-actions">
                        {mode !== 'subscriptions' && (
                          <button onClick={() => customize(shop)}>Customize POS</button>
                        )}
                        {mode !== 'pos' && (
                          <>
                            <button disabled={busy} onClick={() => renew(shop)}>
                              Record renewal
                            </button>
                            <Link to={'/admin/payments?shop=' + shop.id}>Payments</Link>
                          </>
                        )}
                        {mode === 'subscriptions' && !shop.suspended && (
                          <a
                            href={
                              'mailto:' +
                              encodeURIComponent(shop.email).replace('%40', '@') +
                              '?subject=' +
                              encodeURIComponent('SellerDesk LK subscription · ' + shop.reference) +
                              '&body=' +
                              encodeURIComponent(
                                'Hello ' +
                                  shop.name +
                                  ',\n\n' +
                                  (shop.paid_until
                                    ? 'Your SellerDesk LK subscription is paid through ' +
                                      date(shop.paid_until) +
                                      '.'
                                    : 'Your SellerDesk LK subscription is awaiting activation.') +
                                  ' The fee for 30 days is ' +
                                  money(shop.monthly_fee_cents) +
                                  '. Please include ' +
                                  shop.reference +
                                  ' with your bank transfer. If you have already paid, please share the payment reference.\n\nSEO PLUS',
                              )
                            }
                          >
                            Draft reminder
                          </a>
                        )}
                        {mode === 'sellers' && (
                          <button className="text-button" disabled={busy} onClick={() => void toggle(shop)}>
                            {shop.suspended ? 'Restore access' : 'Suspend'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}
      <Pagination page={page} count={count} setPage={setPage} />
    </section>
  );
}
function day(value: string) {
  return new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' });
}
function exportReceipts(rows: PaymentRow[]) {
  const cells = [
    ['Date (Sri Lanka)', 'Shop', 'Shop reference', 'Payment reference', 'Days', 'LKR', 'Paid through'],
    ...rows.map((p) => [
      day(p.created_at),
      p.shops?.name,
      p.shops?.reference,
      p.reference,
      p.months * 30,
      (p.amount_cents / 100).toFixed(2),
      day(p.paid_until),
    ]),
  ];
  const csv = cells
    .map((row) =>
      row
        .map((value) => {
          const v = String(value ?? '');
          return '"' + (/^\s*[=+@-]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"';
        })
        .join(','),
    )
    .join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'subscription-payments-' + today() + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function Receipts({ report, rev }: { report: boolean; rev: number }) {
  const [params] = useSearchParams();
  const id = params.get('shop');
  const [receipt, showReceipt] = useState<PaymentRow | null>(null);
  const thisYear = report && params.get('period') !== 'all';
  const [rows, setRows] = useState<PaymentRow[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const [page, setPage] = useState(0),
    [term, setTerm] = useState('');
  const [from, setFrom] = useState(thisYear ? today().slice(0, 4) + '-01-01' : ''),
    [to, setTo] = useState(thisYear ? today() : '');
  useEffect(() => {
    let alive = true;
    async function load() {
      setPage(0);
      setLoading(true);
      setError('');
      setRows([]);
      if (from && to && from > to) {
        setLoading(false);
        setError('End date must be on or after start date.');
        return;
      }
      const found: PaymentRow[] = [];
      for (let offset = 0; alive;) {
        let request = db!
          .from('subscription_payments')
          .select(receiptColumns, { count: 'exact' })
          .order('created_at', { ascending: false })
          .order('id');
        if (id) request = request.eq('shop_id', id);
        if (from) request = request.gte('created_at', from + 'T00:00:00+05:30');
        if (to)
          request = request.lt(
            'created_at',
            new Date(Date.parse(to + 'T00:00:00+05:30') + 86400000).toISOString(),
          );
        const { data, error, count } = await request.range(offset, offset + 499);
        if (!alive) return;
        if (error) {
          setError(error.message);
          setLoading(false);
          return;
        }
        found.push(...(data as unknown as PaymentRow[]));
        offset += data.length;
        if (!data.length || offset >= (count ?? 0)) break;
      }
      if (alive) {
        setRows(found);
        setLoading(false);
      }
    }
    void load();
    return () => {
      alive = false;
    };
  }, [from, to, id, rev]);
  const matches = rows.filter((p) =>
    [p.reference, p.shops?.name, p.shops?.reference]
      .join(' ')
      .toLowerCase()
      .includes(term.trim().toLowerCase()),
  );
  const months = new Map<string, number>();
  let total = 0;
  for (const p of matches) {
    const key = day(p.created_at).slice(0, 7);
    months.set(key, (months.get(key) ?? 0) + p.amount_cents);
    total += p.amount_cents;
  }
  const max = Math.max(1, ...months.values());
  return (
    <>
      <div className="adm-filters adm-box">
        <label>
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          Through
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label>
          Find payments
          <input
            type="search"
            placeholder="Shop or reference"
            value={term}
            onChange={(e) => {
              setPage(0);
              setTerm(e.target.value);
            }}
          />
        </label>
        <button
          onClick={() => {
            setTerm('');
            setFrom('');
            setTo('');
            setPage(0);
          }}
        >
          All time
        </button>
        <button disabled={!matches.length || loading} onClick={() => exportReceipts(matches)}>
          <Download size={16} />
          Export CSV
        </button>
        {id && <Link to="/admin/payments">All shops</Link>}
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <Notice>{error}</Notice>
      ) : (
        <>
          <div className="adm-alerts">
            <span>
              Received <b>{money(total)}</b>
            </span>
            <span>
              Payments <b>{matches.length}</b>
            </span>
            <span>
              Paying sellers <b>{new Set(matches.map((p) => p.shop_id)).size}</b>
            </span>
          </div>
          {report && months.size > 0 && (
            <section className="panel settings adm-chart">
              <h2>Monthly receipts</h2>
              {Array.from(months, ([key, value]) => (
                <div key={key}>
                  <span>{key}</span>
                  <div>
                    <i style={{ width: (100 * value) / max + '%' }} />
                  </div>
                  <strong>{money(value)}</strong>
                </div>
              ))}
            </section>
          )}
          <section className="panel">
            {!matches.length ? (
              <Empty title="No payments found">Check the date range or search term.</Empty>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Received</th>
                      <th>Shop</th>
                      <th>Reference</th>
                      <th>Period</th>
                      <th>Paid through</th>
                      <th>Amount</th>
                      <th>Receipt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matches.slice(page * 20, page * 20 + 20).map((p) => (
                      <tr key={p.id}>
                        <td>{date(p.created_at)}</td>
                        <td>
                          {p.shops?.name}
                          <small>{p.shops?.reference}</small>
                        </td>
                        <td>{p.reference}</td>
                        <td>{p.months * 30} days</td>
                        <td>{date(p.paid_until)}</td>
                        <td>
                          <strong>{money(p.amount_cents)}</strong>
                        </td>
                        <td>
                          <button onClick={() => showReceipt(p)}>View receipt</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination page={page} count={matches.length} setPage={setPage} />
          </section>
          {receipt && (
            <Modal title="Subscription receipt" close={() => showReceipt(null)}>
              <div className="admin-receipt">
                <span className="eyebrow">SELLERDESK LK · SEO PLUS</span>
                <h2>{receipt.shops?.name}</h2>
                <p>{receipt.shops?.reference}</p>
                <p>Payment reference · {receipt.reference}</p>
                <p>Received · {date(receipt.created_at)}</p>
                <p>
                  {receipt.months * 30} days · Paid through {date(receipt.paid_until)}
                </p>
                <div className="order-total">
                  <span>Amount received</span>
                  <strong>{money(receipt.amount_cents)}</strong>
                </div>
                <small>Receipt ID · {receipt.id}</small>
              </div>
              <div className="form-actions">
                <button onClick={() => showReceipt(null)}>Close</button>
                <button className="primary" onClick={() => window.print()}>
                  Print / Save PDF
                </button>
              </div>
            </Modal>
          )}
        </>
      )}
    </>
  );
}
const events: Record<string, string> = {
  'seller.invited': 'Seller invited',
  'subscription.renewed': 'Subscription renewed',
  'shop.access_changed': 'Access changed',
  'settings.updated': 'Plan updated',
};
type AuditRow = {
  id: string;
  action: string;
  created_at: string;
  actor_id: string;
  shops: { name: string } | null;
  detail: { suspended?: boolean; amount_cents?: number; fee_cents?: number; reference?: string };
};
function Audit({ rev }: { rev: number }) {
  const [rows, setRows] = useState<AuditRow[]>([]),
    [page, setPage] = useState(0),
    [count, setCount] = useState(0),
    [action, setAction] = useState(''),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    let request = db!
      .from('audit_log')
      .select('id,action,created_at,actor_id,detail,shops(name)', { count: 'exact' })
      .order('created_at', { ascending: false })
      .order('id');
    if (action) request = request.eq('action', action);
    void request.range(page * 20, page * 20 + 19).then((r) => {
      if (!alive) return;
      setLoading(false);
      setError(r.error?.message || '');
      setCount(r.count ?? 0);
      setRows((r.data ?? []) as unknown as AuditRow[]);
    });
    return () => {
      alive = false;
    };
  }, [rev, action, page]);
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>Recorded events</h2>
        <label>
          Event type
          <select
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(0);
            }}
          >
            <option value="">All events</option>
            {Object.entries(events).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <Notice>{error}</Notice>
      ) : !rows.length ? (
        <Empty title="No events">No matching activity recorded.</Empty>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Sri Lanka time</th>
                <th>Event</th>
                <th>Shop</th>
                <th>Details</th>
                <th>Admin ID</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ id, created_at, action, shops, detail, actor_id }) => (
                <tr key={id}>
                  <td>
                    {new Date(created_at).toLocaleString('en-GB', {
                      timeZone: 'Asia/Colombo',
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </td>
                  <td>{events[action] || action}</td>
                  <td>{shops?.name || 'Platform'}</td>
                  <td>
                    {detail.suspended !== undefined
                      ? detail.suspended
                        ? 'Suspended'
                        : 'Restored'
                      : detail.amount_cents
                        ? money(detail.amount_cents)
                        : detail.fee_cents
                          ? money(detail.fee_cents)
                          : '—'}
                    <small>{detail.reference}</small>
                  </td>
                  <td title={actor_id}>{actor_id.slice(0, 8)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={page} count={count} setPage={setPage} />
    </section>
  );
}
function PlanSettings({ saved }: { saved: (text: string) => void }) {
  const [settings, setSettings] = useState<{
    monthly_fee_cents: number;
    payment_instructions: string;
  } | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    void db!
      .from('platform_settings')
      .select('*')
      .single()
      .then((r) => {
        if (alive) {
          if (r.error) setError(r.error.message);
          else setSettings(r.data);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await rpc('update_platform_settings', {
        p_fee_cents: cents(String(f.get('fee'))),
        p_instructions: String(f.get('instructions')),
      });
      saved('Settings saved. The new fee applies to future shop invitations.');
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {error && <Notice>{error}</Notice>}
      {settings ? (
        <section className="panel settings">
          <h2>Plan & payment instructions</h2>
          <p className="muted">
            The default fee applies to newly invited shops. Existing shops keep their agreed fee.
          </p>
          <form onSubmit={saveSettings}>
            <fieldset disabled={busy}>
              <label>
                Default fee · LKR / 30 days
                <input
                  name="fee"
                  type="number"
                  min="0.01"
                  step="0.01"
                  defaultValue={settings.monthly_fee_cents / 100}
                  required
                />
              </label>
              <label>
                Seller payment instructions
                <textarea
                  name="instructions"
                  rows={4}
                  maxLength={2000}
                  defaultValue={settings.payment_instructions}
                  required
                />
              </label>
              <button disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
            </fieldset>
          </form>
        </section>
      ) : (
        !error && <Loading />
      )}
    </>
  );
}
function Invite({
  request,
  close,
  saved,
}: {
  request?: SellerRequest;
  close: () => void;
  saved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const { data, error } = await db!.functions.invoke('invite-seller', {
        body: { name: String(f.get('name')).trim(), email: String(f.get('email')).trim() },
      });
      if (error) {
        if (error.context instanceof Response) {
          const body = await error.context.json();
          throw new Error(body.error ?? error.message);
        }
        throw error;
      }
      if (data?.error) throw new Error(data.error);
      saved();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Invite a seller" close={busy ? () => {} : close}>
      <p className="muted">
        {request && <strong>Requested POS · {request.pos_type}. </strong>}The owner receives an email to set
        their password. Their shop starts with read-only access until you record a subscription payment.
      </p>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <label>
            Shop name
            <input name="name" defaultValue={request?.name} required maxLength={120} autoFocus />
          </label>
          <label>
            Owner email
            <input
              type="email"
              name="email"
              defaultValue={request?.email}
              readOnly={!!request}
              required
              maxLength={254}
            />
          </label>
          <div className="form-actions">
            <button type="button" onClick={close}>
              Cancel
            </button>
            <button className="primary" disabled={busy}>
              {busy ? 'Sending…' : 'Send invitation'}
            </button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
function Renew({ shop, close, saved }: { shop: Shop; close: () => void; saved: () => void }) {
  const [months, setMonths] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [requestId] = useState(crypto.randomUUID());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await rpc('renew_shop', {
        p_shop_id: shop.id,
        p_request_id: requestId,
        p_months: months,
        p_amount_cents: shop.monthly_fee_cents * months,
        p_reference: String(f.get('reference')).trim(),
      });
      saved();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={`Renew · ${shop.name}`} close={busy ? () => {} : close}>
      <p className="muted">
        Confirm the bank transfer before recording it. Paid days are added to the current expiry, or today if
        the plan has expired.
      </p>
      {shop.suspended && (
        <Notice>This shop is suspended. After renewal, restore access separately when appropriate.</Notice>
      )}
      {error && <Notice>{error}</Notice>}
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <label>
            Subscription periods · 30 days each
            <input
              type="number"
              min="1"
              max="24"
              step="1"
              value={months}
              onChange={(e) => setMonths(Number(e.target.value))}
              required
            />
          </label>
          <div className="order-total">
            <span>Payment received</span>
            <strong>{money(shop.monthly_fee_cents * months)}</strong>
          </div>
          <label>
            Bank transfer reference
            <input name="reference" required maxLength={200} />
          </label>
          <label className="checkbox">
            <input type="checkbox" required />I have verified that this payment was received.
          </label>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Confirm payment & renew'}
          </button>
        </fieldset>
      </form>
    </Modal>
  );
}
