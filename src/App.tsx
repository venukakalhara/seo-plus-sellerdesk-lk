import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Check, CircleHelp, LayoutDashboard, LogOut, Package, Plus, ShieldCheck, Store, Wallet, X } from 'lucide-react';
import { access, cents, date, db, configured, message, money, rpc, type Order, type Payment, type Profile, type Shop, type SubscriptionPayment } from './lib';

type AuthState = { session: Session | null; profile: Profile | null; loading: boolean; error: string };
const Auth = createContext<AuthState>({ session: null, profile: null, loading: true, error: '' });
export function App() {
  const [auth, setAuth] = useState<AuthState>({ session: null, profile: null, loading: true, error: '' });
  useEffect(() => {
    if (!db) { setAuth({ session: null, profile: null, loading: false, error: '' }); return; }
    let alive = true;
    let generation = 0;
    const load = async (session: Session | null) => {
      const current = ++generation;
      if (!session) { if (alive) setAuth({ session, profile: null, loading: false, error: '' }); return; }
      if (alive) setAuth(previous => previous.session?.user.id === session.user.id && previous.profile
        ? { ...previous, session }
        : { session, profile: null, loading: true, error: '' });
      const { data, error } = await db!.from('profiles').select('id,role').eq('id', session.user.id).single();
      if (alive && current === generation) setAuth({ session, profile: data, loading: false, error: error ? 'Your account has not been provisioned. Contact SEO PLUS.' : '' });
    };
    db.auth.getSession().then(({ data, error }) => { if (error && alive) setAuth({ session: null, profile: null, loading: false, error: message(error) }); else void load(data.session); });
    const { data: listener } = db.auth.onAuthStateChange((_event, session) => { window.setTimeout(() => { if (alive) void load(session); }, 0); });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);
  return <Auth.Provider value={auth}><Routes>
    <Route path="/login" element={<Login />} /><Route path="/admin/login" element={<Login admin />} />
    <Route path="/auth/password" element={<Password />} />
    <Route element={<Guard role="seller" />}><Route element={<Shell />}><Route path="/dashboard" element={<Seller />} /><Route path="/orders" element={<Seller ordersOnly />} /><Route path="/subscription" element={<Subscription />} /></Route></Route>
    <Route element={<Guard role="admin" />}><Route element={<Shell admin />}><Route path="/admin" element={<Admin />} /></Route></Route>
    <Route path="*" element={<Navigate to={auth.profile?.role === 'admin' ? '/admin' : '/dashboard'} replace />} />
  </Routes></Auth.Provider>;
}
function Brand() { return <div className="brand"><div className="brand-icon"><Store size={23} /></div><div>SellerDesk <span>LK</span><small>BY SEO PLUS</small></div></div>; }
function Notice({ children, good = false }: { children: ReactNode; good?: boolean }) { return <div className={`notice ${good ? 'success' : ''}`} role={good ? 'status' : 'alert'}>{children}</div>; }
function Loading() { return <div className="loading" role="status">Loading your workspace…</div>; }
function Setup() { return <Notice>Workspace connection pending. Add your Supabase project URL and public key to <code>.env.local</code>, apply the database migration, then restart the app. Follow the setup steps in README.md.</Notice>; }
function Guard({ role }: { role: Profile['role'] }) {
  const auth = useContext(Auth);
  if (auth.loading) return <Loading />;
  if (!configured || !auth.session) return <Navigate to={role === 'admin' ? '/admin/login' : '/login'} replace />;
  if (auth.error) return <div className="center-card"><Notice>{auth.error}</Notice><button onClick={() => void db!.auth.signOut()}>Sign out</button></div>;
  if (auth.profile?.role !== role) return <Navigate to={auth.profile?.role === 'admin' ? '/admin' : '/dashboard'} replace />;
  return <Outlet />;
}
function Login({ admin = false }: { admin?: boolean }) {
  const auth = useContext(Auth);
  const [reset, setReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const location = useLocation();
  useEffect(() => { setError(''); setSuccess(''); setReset(false); }, [location.pathname]);
  if (auth.session && auth.profile && !reset) return <Navigate to={auth.profile.role === 'admin' ? '/admin' : '/dashboard'} replace />;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!db) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(''); setSuccess('');
    try {
      const email = String(form.get('email')).trim();
      if (reset) {
        const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/auth/password` });
        if (error) throw error;
        setSuccess('If this email has an account, a password reset link is on its way.');
      } else {
        const { error } = await db.auth.signInWithPassword({ email, password: String(form.get('password')) });
        if (error) throw error;
      }
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <div className="auth-page"><section className="auth-story"><Brand /><div><span className="eyebrow">LESS ADMIN. MORE BUSINESS.</span><h1>Your business.<br />A little clearer.</h1><p>Orders, customer payments, and the details that keep your day moving. All in one place.</p><div className="story-note"><ShieldCheck /><span>A separate, secure workspace<br />for every business.</span></div></div><small>Made for independent businesses in Sri Lanka.</small></section><section className="auth-form"><div className="auth-mobile-brand"><Brand /></div><div className="auth-card"><span className="eyebrow">{admin ? 'SEO PLUS · PLATFORM ADMIN' : 'WELCOME TO YOUR WORKSPACE'}</span><h2>{reset ? 'Reset your password' : admin ? 'Admin sign in' : 'Good to see you.'}</h2><p className="muted">{reset ? 'We’ll email you a link to choose a new password.' : admin ? 'Manage shops, access, and subscriptions.' : 'Sign in to stay on top of your shop.'}</p>{!configured && <Setup />}{(error || auth.error) && <Notice>{error || auth.error}</Notice>}{success && <Notice good>{success}</Notice>}<form onSubmit={submit}><label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@yourbusiness.lk" required maxLength={254} /></label>{!reset && <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>}<button className="primary full" disabled={!configured || busy}>{busy ? 'Please wait…' : reset ? 'Send reset link' : 'Sign in'}</button></form><button className="text-button" onClick={() => { setReset(!reset); setError(''); setSuccess(''); }}>{reset ? 'Back to sign in' : 'Forgot your password?'}</button><div className="auth-footer">{admin ? <Link to="/login">Seller sign in</Link> : <><p>New here? Ask SEO PLUS for a seller invitation.</p><Link to="/admin/login">Platform admin sign in</Link></>}</div></div><small className="auth-bottom">SEO PLUS SellerDesk LK · Built around your business</small></section></div>;
}
function Password() {
  const auth = useContext(Auth);
  const navigate = useNavigate();
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    if (form.get('password') !== form.get('confirm')) { setError('Passwords do not match.'); return; }
    setBusy(true); setError('');
    try { const { error } = await db!.auth.updateUser({ password: String(form.get('password')) }); if (error) throw error; navigate(auth.profile?.role === 'admin' ? '/admin' : '/dashboard', { replace: true }); }
    catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  if (auth.loading) return <Loading />;
  return <div className="center-card"><Brand /><h1>Set your password</h1>{error && <Notice>{error}</Notice>}{auth.session ? <form onSubmit={submit}><label>New password<input type="password" name="password" minLength={12} autoComplete="new-password" required /></label><label>Confirm password<input type="password" name="confirm" minLength={12} autoComplete="new-password" required /></label><p className="muted">Use at least 12 characters.</p><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button></form> : <Notice>This invitation or reset link is missing, expired, or already used. <Link to="/login">Return to sign in</Link> to request a reset link.</Notice>}</div>;
}
function Shell({ admin = false }: { admin?: boolean }) {
  const auth = useContext(Auth); const [error, setError] = useState('');
  async function logout() { const { error } = await db!.auth.signOut(); if (error) setError(message(error)); }
  return <div className="app-shell"><aside className="sidebar"><Brand /><div className="workspace-tag">{admin ? 'PLATFORM WORKSPACE' : 'SELLER WORKSPACE'}</div><nav>{admin ? <NavLink to="/admin"><ShieldCheck size={19} />Overview</NavLink> : <><NavLink to="/dashboard"><LayoutDashboard size={19} />Overview</NavLink><NavLink to="/orders"><Package size={19} />Orders & payments</NavLink><NavLink to="/subscription"><Wallet size={19} />Subscription</NavLink></>}</nav><div className="sidebar-bottom"><div className="help-card"><CircleHelp size={19} /><strong>A little help?</strong><p>Contact SEO PLUS for account and renewal support.</p></div><div className="account"><span className="avatar">{admin ? 'SP' : auth.session?.user.email?.slice(0, 2).toUpperCase()}</span><div><strong>{admin ? 'Platform admin' : 'Shop owner'}</strong><small>{auth.session?.user.email}</small></div></div><button className="logout" onClick={() => void logout()}><LogOut size={17} />Sign out</button></div></aside><div className="main"><header className="topbar"><span>{admin ? 'SEO PLUS / Platform overview' : 'Your workspace'}</span><span className="topbar-date">{date(new Date().toISOString())} · Sri Lanka</span></header>{error && <Notice>{error}</Notice>}<Outlet /><footer className="page-footer">SellerDesk LK <span>Thoughtfully built for your everyday business.</span></footer></div></div>;
}
function Metric({ label, value, note }: { label: string; value: string | number; note: string }) { return <div className="metric"><span>{label}</span><strong>{value}</strong><small>{note}</small></div>; }
function Status({ value }: { value: string }) { return <span className={`badge ${value.toLowerCase()}`}>{value}</span>; }
function Empty({ title, children }: { title: string; children: ReactNode }) { return <div className="empty"><Package size={30} /><h3>{title}</h3><p>{children}</p></div>; }
function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLElement>(null);
  const onClose = useRef(close); onClose.current = close;
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const focusable = () => Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]') ?? []).filter(el => !el.matches(':disabled') && el.offsetParent !== null);
    const initial = dialog.current?.querySelector<HTMLElement>('[autofocus]') ?? focusable()[0]; initial?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose.current(); }
      if (event.key === 'Tab') {
        const items = focusable(), first = items[0], last = items.at(-1);
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && (document.activeElement === first || !dialog.current?.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || !dialog.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', handler); const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', handler); document.body.style.overflow = previous; previousFocus?.focus(); };
  }, []);
  return <div className="modal-backdrop"><section ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label={title}><div className="section-heading"><h2>{title}</h2><button className="icon-button" onClick={close} aria-label="Close dialog"><X /></button></div>{children}</section></div>;
}
type Summary = { sales_cents: number; outstanding_cents: number; order_count: number; today_orders: number; received_cents: number };
function Seller({ ordersOnly = false }: { ordersOnly?: boolean }) {
  const [shop, setShop] = useState<Shop | null>(null); const [orders, setOrders] = useState<Order[]>([]); const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState(''); const [loading, setLoading] = useState(true); const [page, setPage] = useState(0); const [count, setCount] = useState(0); const [query, setQuery] = useState(''); const [search, setSearch] = useState('');
  const [newOrder, setNewOrder] = useState(false); const [selected, setSelected] = useState<Order | null>(null); const [notice, setNotice] = useState(''); const [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true; setLoading(true); setError('');
    async function load() {
      try {
        const { data: s, error: shopError } = await db!.from('shops').select('*').single(); if (shopError) throw shopError;
        if (!alive) return; setShop(s);
        if (s.suspended) { setOrders([]); setSummary(null); return; }
        let request = db!.from('orders').select('*', { count: 'exact' }).order('created_at', { ascending: false }).range(page * 20, page * 20 + 19);
        if (search) request = request.ilike('customer_name', `%${search.replace(/[%_]/g, '')}%`);
        const [result, stats] = await Promise.all([request, rpc<Summary>('seller_summary')]); if (result.error) throw result.error;
        if (alive) { setOrders(result.data); setCount(result.count ?? 0); setSummary(stats); }
      } catch (error) { if (alive) setError(message(error)); } finally { if (alive) setLoading(false); }
    }
    void load(); return () => { alive = false; };
  }, [page, search, revision]);
  const writable = shop && access(shop) === 'Active';
  function saved() { setNewOrder(false); setSelected(null); setNotice('Saved to your shop.'); setRevision(v => v + 1); }
  return <main className="content"><div className="page-heading"><div><span className="eyebrow">{shop?.name ?? 'YOUR BUSINESS, AT A GLANCE'}</span><h1>{ordersOnly ? 'Orders & payments' : 'A clearer view of your day.'}</h1><p className="muted">{ordersOnly ? 'Every order. Every payment. One reliable record.' : 'Here’s where your business stands.'}</p></div><button className="primary" disabled={!writable || loading} onClick={() => { setNotice(''); setNewOrder(true); }}><Plus size={18} />New order</button></div>{error && <Notice>{error}</Notice>}{notice && <Notice good>{notice}</Notice>}{shop && access(shop) !== 'Active' && <Notice>{shop.suspended ? 'Your shop is suspended. Contact SEO PLUS to restore access.' : <>Your subscription is inactive. Your existing records remain available. <Link to="/subscription">View renewal instructions</Link> to add orders and payments.</>}</Notice>}
    {loading ? <Loading /> : shop?.suspended ? null : <>{!ordersOnly && summary && <><div className="metrics"><Metric label="Sales value" value={money(summary.sales_cents)} note="All recorded orders" /><Metric label="Payments received" value={money(summary.received_cents)} note="All customer payments" /><Metric label="Still to collect" value={money(summary.outstanding_cents)} note="Outstanding customer balances" /><Metric label="Orders today" value={summary.today_orders} note="Based on Sri Lanka time" /></div><div className="subscription-strip"><div><ShieldCheck size={20} /><strong>Your workspace</strong><Status value={shop ? access(shop) : 'Expired'} /></div><span>Paid through {date(shop?.paid_until ?? null)} <Link to="/subscription">View plan <ArrowUpRight size={15} /></Link></span></div></>}
    <section className="panel"><div className="section-heading"><div><h2>{ordersOnly ? 'Your orders' : 'Recent orders'}</h2><p className="muted">{count} {count === 1 ? 'order' : 'orders'}{search ? ' matching your search' : ' in your workspace'}</p></div><form className="search" onSubmit={e => { e.preventDefault(); setSearch(query.trim()); setPage(0); }}><input aria-label="Search by customer name" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search customers…" /><button>Search</button></form></div>{orders.length === 0 ? <Empty title={search ? 'No matching orders' : 'Your first order starts here'}>{search ? 'Try another customer name.' : 'Add an order and its advance payment. Your totals will update automatically.'}</Empty> : <div className="table-scroll"><table><thead><tr><th>Customer / order</th><th>Date</th><th>Order value</th><th>Outstanding</th><th>Payment</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{orders.map(order => <tr key={order.id}><td><strong>{order.customer_name}</strong><small>#{order.id.slice(0, 8).toUpperCase()}</small></td><td>{date(order.created_at)}</td><td>{money(order.total_cents)}</td><td>{money(order.total_cents - order.paid_cents)}</td><td><Status value={order.paid_cents === order.total_cents ? 'Paid' : order.paid_cents ? 'Partial' : 'Unpaid'} /></td><td><button className="text-button" onClick={() => setSelected(order)}>View order</button></td></tr>)}</tbody></table></div>}<Pagination page={page} count={count} setPage={setPage} /></section></>}
    {newOrder && <NewOrder close={() => setNewOrder(false)} saved={saved} />}{selected && <OrderDetail order={selected} writable={Boolean(writable)} close={() => setSelected(null)} saved={saved} />}
  </main>;
}
function Pagination({ page, count, setPage }: { page: number; count: number; setPage: (page: number) => void }) { if (count <= 20) return null; return <div className="pagination"><span>{page * 20 + 1}–{Math.min((page + 1) * 20, count)} of {count}</span><button disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><button disabled={(page + 1) * 20 >= count} onClick={() => setPage(page + 1)}>Next</button></div>; }
type DraftLine = { id: string; description: string; quantity: string; price: string };
const blankLine = (): DraftLine => ({ id: crypto.randomUUID(), description: '', quantity: '1', price: '' });
function NewOrder({ close, saved }: { close: () => void; saved: () => void }) {
  const [lines, setLines] = useState<DraftLine[]>([blankLine()]); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [requestId] = useState(crypto.randomUUID());
  const [attempted, setAttempted] = useState(false);
  const total = lines.reduce((sum, line) => sum + (Number(line.price) || 0) * (Number(line.quantity) || 0), 0);
  const update = (id: string, key: keyof DraftLine, value: string) => setLines(lines.map(line => line.id === id ? { ...line, [key]: value } : line));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setError('');
    try {
      const payload = { p_request_id: requestId, p_customer_name: String(form.get('customer')), p_customer_phone: String(form.get('phone')), p_note: String(form.get('note')), p_lines: lines.map(line => ({ description: line.description, quantity: Number(line.quantity), unit_price_cents: cents(line.price) })), p_advance_cents: cents(String(form.get('advance') || '0')), p_method: String(form.get('method')) };
      setAttempted(true); await rpc('create_order', payload); saved();
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <Modal title="New order" close={busy ? () => {} : close}>{error && <Notice>{error} {attempted && 'Retry keeps the same request ID. Check the order list before starting over.'}</Notice>}<form onSubmit={submit}><fieldset disabled={busy}><div className="form-grid"><label>Customer name<input name="customer" required maxLength={160} autoFocus /></label><label>Phone <span className="optional">optional</span><input name="phone" type="tel" maxLength={40} /></label></div><h3>Order items</h3>{lines.map((line, index) => <div className="line-item" key={line.id}><label>Item {index + 1}<input value={line.description} onChange={e => update(line.id, 'description', e.target.value)} required maxLength={200} placeholder="Product or service" /></label><label>Quantity<input type="number" min="1" max="100000" step="1" value={line.quantity} onChange={e => update(line.id, 'quantity', e.target.value)} required /></label><label>Unit price · LKR<input type="number" min="0.01" step="0.01" value={line.price} onChange={e => update(line.id, 'price', e.target.value)} required /></label>{lines.length > 1 && <button className="icon-button" type="button" aria-label={`Remove item ${index + 1}`} onClick={() => setLines(lines.filter(x => x.id !== line.id))}><X size={17} /></button>}</div>)}<button type="button" className="text-button" disabled={lines.length >= 100} onClick={() => setLines([...lines, blankLine()])}><Plus size={16} />Add item</button><div className="order-total"><span>Order total</span><strong>{money(Math.round(total * 100))}</strong></div><div className="form-grid"><label>Advance payment · LKR<input name="advance" type="number" defaultValue="0" min="0" max={total} step="0.01" required /></label><label>Payment method<select name="method"><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option></select></label></div><label>Notes <span className="optional">optional</span><textarea name="note" maxLength={2000} rows={2} /></label><div className="form-actions"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save order'}</button></div></fieldset></form></Modal>;
}
function OrderDetail({ order, writable, close, saved }: { order: Order; writable: boolean; close: () => void; saved: () => void }) {
  const [lines, setLines] = useState<{ id: string; description: string; quantity: number; unit_price_cents: number }[]>([]); const [payments, setPayments] = useState<Payment[]>([]);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const [requestId] = useState(crypto.randomUUID());
  useEffect(() => { let alive = true; async function load() { const [l, p] = await Promise.all([db!.from('order_lines').select('*').eq('order_id', order.id), db!.from('payments').select('*').eq('order_id', order.id).order('created_at')]); if (!alive) return; if (l.error || p.error) setError(message(l.error || p.error)); else { setLines(l.data); setPayments(p.data); } setLoading(false); } void load(); return () => { alive = false; }; }, [order.id]);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setError(''); try { await rpc('record_payment', { p_order_id: order.id, p_request_id: requestId, p_amount_cents: cents(String(form.get('amount'))), p_method: String(form.get('method')), p_reference: String(form.get('reference')) }); saved(); } catch (error) { setError(message(error)); } finally { setBusy(false); } }
  return <Modal title={`Order #${order.id.slice(0, 8).toUpperCase()}`} close={busy ? () => {} : close}><div className="detail-customer"><h3>{order.customer_name}</h3><p>{order.customer_phone || 'No phone recorded'} · {date(order.created_at)}</p></div>{error && <Notice>{error}</Notice>}{loading ? <Loading /> : <><div className="detail-lines">{lines.map(line => <div key={line.id}><span>{line.description}<small>{line.quantity} × {money(line.unit_price_cents)}</small></span><strong>{money(line.quantity * line.unit_price_cents)}</strong></div>)}</div>{order.note && <p className="note-text">{order.note}</p>}<div className="order-total"><span>Outstanding balance</span><strong>{money(order.total_cents - order.paid_cents)}</strong></div><h3>Payment history</h3>{payments.length ? payments.map(payment => <div className="payment-row" key={payment.id}><span>{payment.method === 'cash' ? 'Cash' : 'Bank transfer'}<small>{date(payment.created_at)} · {payment.reference || 'No reference'}</small></span><strong>{money(payment.amount_cents)}</strong></div>) : <p className="muted">No payments recorded yet.</p>}{writable && order.paid_cents < order.total_cents && <form className="payment-form" onSubmit={submit}><h3>Record a payment</h3><fieldset disabled={busy}><div className="form-grid"><label>Amount · LKR<input name="amount" type="number" min="0.01" step="0.01" max={(order.total_cents - order.paid_cents) / 100} required /></label><label>Method<select name="method"><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option></select></label></div><label>Reference <span className="optional">optional</span><input name="reference" maxLength={200} /></label><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Record payment'}</button></fieldset></form>}</>}</Modal>;
}
function Subscription() {
  const [shop, setShop] = useState<Shop | null>(null); const [instructions, setInstructions] = useState(''); const [error, setError] = useState('');
  useEffect(() => { let alive = true; async function load() { const [s, settings] = await Promise.all([db!.from('shops').select('*').single(), db!.from('platform_settings').select('payment_instructions').single()]); if (!alive) return; if (s.error || settings.error) setError(message(s.error || settings.error)); else { setShop(s.data); setInstructions(settings.data.payment_instructions); } } void load(); return () => { alive = false; }; }, []);
  return <main className="content"><div className="page-heading"><div><span className="eyebrow">YOUR SELLERDESK PLAN</span><h1>A home for your business.</h1><p className="muted">Your subscription and renewal details, in one place.</p></div></div>{error && <Notice>{error}</Notice>}{shop ? <div className="subscription-grid"><section className="plan-card"><div className="section-heading"><h2>Seller plan</h2><Status value={access(shop)} /></div><div className="plan-price">{money(shop.monthly_fee_cents)}<span>/ 30 days</span></div><p>One shop. One owner. A clearer working day.</p><ul><li><Check size={17} />Order and customer payment records</li><li><Check size={17} />Secure access across your devices</li><li><Check size={17} />Read access after your plan expires</li></ul><hr /><dl><dt>Shop reference</dt><dd>{shop.reference}</dd><dt>Paid through</dt><dd>{date(shop.paid_until)}</dd></dl></section><section className="panel renewal"><h2>How to renew</h2><p className="muted">Make your bank transfer and share the payment reference with SEO PLUS. Your admin will confirm the payment and extend your access.</p><div className="instructions">{instructions}</div><p>Include <strong>{shop.reference}</strong> with your payment.</p><small>Renew early without losing paid days. A suspended account also needs the admin to restore access.</small></section></div> : !error && <Loading />}</main>;
}
type AdminSummary = { shops: number; active: number; expired: number; upcoming: number; received_cents: number };
function Admin() {
  const [shops, setShops] = useState<Shop[]>([]); const [stats, setStats] = useState<AdminSummary | null>(null); const [receipts, setReceipts] = useState<SubscriptionPayment[]>([]); const [page, setPage] = useState(0); const [count, setCount] = useState(0);
  const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [loading, setLoading] = useState(true); const [invite, setInvite] = useState(false); const [renew, setRenew] = useState<Shop | null>(null); const [rev, setRev] = useState(0); const [busy, setBusy] = useState(false); const [settings, setSettings] = useState<{ monthly_fee_cents: number; payment_instructions: string } | null>(null);
  useEffect(() => { let alive = true; setLoading(true); setError(''); async function load() { try { const [s, summary, p, config] = await Promise.all([db!.from('shops').select('*', { count: 'exact' }).order('created_at', { ascending: false }).range(page * 20, page * 20 + 19), rpc<AdminSummary>('admin_summary'), db!.from('subscription_payments').select('*').order('created_at', { ascending: false }).limit(10), db!.from('platform_settings').select('*').single()]); if (s.error || p.error || config.error) throw s.error || p.error || config.error; if (alive) { setShops(s.data); setStats(summary); setCount(s.count ?? 0); setReceipts(p.data); setSettings(config.data); } } catch (error) { if (alive) setError(message(error)); } finally { if (alive) setLoading(false); } } void load(); return () => { alive = false; }; }, [page, rev]);
  function saved(text: string) { setInvite(false); setRenew(null); setNotice(text); setRev(v => v + 1); }
  async function toggle(shop: Shop) { if (!window.confirm(`${shop.suspended ? 'Restore access for' : 'Suspend'} ${shop.name}? ${shop.suspended ? 'Subscription expiry still applies.' : 'This blocks access to business records.'}`)) return; setBusy(true); setError(''); try { await rpc('set_shop_suspended', { p_shop_id: shop.id, p_suspended: !shop.suspended }); saved('Shop access updated.'); } catch (error) { setError(message(error)); } finally { setBusy(false); } }
  async function saveSettings(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const f = new FormData(event.currentTarget); setBusy(true); setError(''); try { await rpc('update_platform_settings', { p_fee_cents: cents(String(f.get('fee'))), p_instructions: String(f.get('instructions')) }); saved('Settings saved. The new fee applies to future shop invitations.'); } catch (error) { setError(message(error)); } finally { setBusy(false); } }
  return <main className="content"><div className="page-heading"><div><span className="eyebrow">SEO PLUS · PLATFORM OVERVIEW</span><h1>Small businesses. Big picture.</h1><p className="muted">Manage your sellers and keep their workspaces running.</p></div><button className="primary" onClick={() => setInvite(true)}><Plus size={18} />Invite seller</button></div>{error && <Notice>{error}</Notice>}{notice && <Notice good>{notice}</Notice>}{loading ? <Loading /> : <>{stats && <div className="metrics"><Metric label="Seller workspaces" value={stats.shops} note={`${stats.active} active · ${stats.expired} expired`} /><Metric label="Active subscriptions" value={stats.active} note="Paid and ready to work" /><Metric label="Renewing soon" value={stats.upcoming} note="In the next 7 days" /><Metric label="Subscription receipts" value={money(stats.received_cents)} note="SEO PLUS income · all time" /></div>}<section className="panel"><div className="section-heading"><div><h2>Seller workspaces</h2><p className="muted">Customer sales stay separate from your subscription income.</p></div></div>{shops.length ? <div className="table-scroll"><table><thead><tr><th>Shop</th><th>Access</th><th>Paid through</th><th>Plan / 30 days</th><th>Manage</th></tr></thead><tbody>{shops.map(shop => <tr key={shop.id}><td><strong>{shop.name}</strong><small>{shop.email}</small><small>{shop.reference}</small></td><td><Status value={access(shop)} /></td><td>{date(shop.paid_until)}</td><td>{money(shop.monthly_fee_cents)}</td><td><div className="table-actions"><button disabled={busy} onClick={() => setRenew(shop)}>Record renewal</button><button className="text-button" disabled={busy} onClick={() => void toggle(shop)}>{shop.suspended ? 'Restore access' : 'Suspend'}</button></div></td></tr>)}</tbody></table></div> : <Empty title="Your first seller starts here">Invite a shop owner by email, then activate their plan once payment is confirmed.</Empty>}<Pagination page={page} count={count} setPage={setPage} /></section><div className="admin-bottom"><section className="panel"><div className="section-heading"><h2>Latest subscription payments</h2></div>{receipts.length ? receipts.map(p => <div className="payment-row" key={p.id}><span>{p.reference}<small>{date(p.created_at)} · {p.months * 30} days</small></span><strong>{money(p.amount_cents)}</strong></div>) : <p className="muted padded">Confirmed subscription payments will appear here.</p>}</section>{settings && <section className="panel settings"><h2>Plan & payment instructions</h2><p className="muted">The default fee applies to newly invited shops. Existing shops keep their agreed fee.</p><form onSubmit={saveSettings}><fieldset disabled={busy}><label>Default fee · LKR / 30 days<input name="fee" type="number" min="0.01" step="0.01" defaultValue={settings.monthly_fee_cents / 100} required /></label><label>Seller payment instructions<textarea name="instructions" rows={4} maxLength={2000} defaultValue={settings.payment_instructions} required /></label><button disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button></fieldset></form></section>}</div></>}{invite && <Invite close={() => setInvite(false)} saved={() => saved('Seller invitation sent. Confirm payment to activate their plan.')} />}{renew && <Renew shop={renew} close={() => setRenew(null)} saved={() => saved('Subscription payment recorded and access extended.')} />}</main>;
}
function Invite({ close, saved }: { close: () => void; saved: () => void }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const f = new FormData(event.currentTarget); setBusy(true); setError(''); try { const { data, error } = await db!.functions.invoke('invite-seller', { body: { name: String(f.get('name')).trim(), email: String(f.get('email')).trim() } }); if (error) { if (error.context instanceof Response) { const body = await error.context.json(); throw new Error(body.error ?? error.message); } throw error; } if (data?.error) throw new Error(data.error); saved(); } catch (error) { setError(message(error)); } finally { setBusy(false); } }
  return <Modal title="Invite a seller" close={busy ? () => {} : close}><p className="muted">The owner receives an email to set their password. Their shop starts with read-only access until you record a subscription payment.</p>{error && <Notice>{error}</Notice>}<form onSubmit={submit}><fieldset disabled={busy}><label>Shop name<input name="name" required maxLength={120} autoFocus /></label><label>Owner email<input type="email" name="email" required maxLength={254} /></label><div className="form-actions"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Sending…' : 'Send invitation'}</button></div></fieldset></form></Modal>;
}
function Renew({ shop, close, saved }: { shop: Shop; close: () => void; saved: () => void }) {
  const [months, setMonths] = useState(1); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [requestId] = useState(crypto.randomUUID());
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const f = new FormData(event.currentTarget); setBusy(true); setError(''); try { await rpc('renew_shop', { p_shop_id: shop.id, p_request_id: requestId, p_months: months, p_amount_cents: shop.monthly_fee_cents * months, p_reference: String(f.get('reference')).trim() }); saved(); } catch (error) { setError(message(error)); } finally { setBusy(false); } }
  return <Modal title={`Renew · ${shop.name}`} close={busy ? () => {} : close}><p className="muted">Confirm the bank transfer before recording it. Paid days are added to the current expiry, or today if the plan has expired.</p>{shop.suspended && <Notice>This shop is suspended. After renewal, restore access separately when appropriate.</Notice>}{error && <Notice>{error}</Notice>}<form onSubmit={submit}><fieldset disabled={busy}><label>Subscription periods · 30 days each<input type="number" min="1" max="24" step="1" value={months} onChange={e => setMonths(Number(e.target.value))} required /></label><div className="order-total"><span>Payment received</span><strong>{money(shop.monthly_fee_cents * months)}</strong></div><label>Bank transfer reference<input name="reference" required maxLength={200} /></label><label className="checkbox"><input type="checkbox" required />I have verified that this payment was received.</label><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Confirm payment & renew'}</button></fieldset></form></Modal>;
}
