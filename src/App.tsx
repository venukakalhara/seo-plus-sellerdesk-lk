import {slipsFor} from './receipt';
import {PrinterSettings,BillPrint,SavedBill} from './Printers';
import {UsersRound,ContactRound,ClipboardList,Tags,BookOpen,Receipt,ChartNoAxesCombined,Building2,CreditCard,Download,Gift,Printer,ShoppingBasket} from 'lucide-react';
import {PosFields,PosSummary,PosBoard,featuresFor,orderDetails,viewKeys} from './BusinessPos';
import {WorkspaceProvider,BusinessSetupGate,useWorkspace,useEnabled,Locked,LockBadge} from './Workspace';
import {BusinessSettings} from './business-settings';
import {CashDrawer,Expenses,Reports,OrderFinance,CashHint,outstanding,refundDue} from './pos';

import { DocumentButton, DueDateEditor } from './order-extras';
import { lazy, Suspense, createContext, useContext, useEffect, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Check, CircleHelp, LayoutDashboard, LogOut, Package, Plus, ShieldCheck, Store, Wallet, X } from 'lucide-react';
import { Directory, OrderProgress, RecordPicker } from './seller-tools';
import { Notice, Loading, Status, Empty, Modal, Pagination } from './ui';
import { access, cents, date, db, configured, message, money, rpc, type Order, type Payment, type Profile, type Shop } from './lib';

const Checkout=lazy(()=>import('./Checkout').then(m=>({default:m.Checkout})));
const Team=lazy(()=>import('./Team').then(m=>({default:m.Team})));
const CashierDesk=lazy(()=>import('./Team').then(m=>({default:m.CashierDesk})));
const Admin=lazy(()=>import('./Admin').then(m=>({default:m.Admin})));
const AdminNav=lazy(()=>import('./Admin').then(m=>({default:m.AdminNav})));
const PublicSite=lazy(()=>import('./PublicSite').then(m=>({default:m.PublicSite})));
const Purchases=lazy(()=>import('./inventory-operations').then(m=>({default:m.Purchases})));
const Suppliers=lazy(()=>import('./inventory-operations').then(m=>({default:m.Suppliers})));
const InventoryActivity=lazy(()=>import('./inventory-operations').then(m=>({default:m.InventoryActivity})));
const Inventory=lazy(()=>import('./inventory').then(m=>({default:m.Inventory})));
const StockReturnPanel=lazy(()=>import('./inventory-returns'));
const DailyOverview=lazy(()=>import('./DailyOverview'));
const DataExport=lazy(()=>import('./DataExport'));
const Reorder=lazy(()=>import('./Reorder'));
const Batches=lazy(()=>import('./Batches'));
const Loyalty=lazy(()=>import('./Loyalty'));
const CreditBook=lazy(()=>import('./CreditBook'));
type AuthState = { session: Session | null; profile: Profile | null; loading: boolean; error: string };
const Auth = createContext<AuthState>({ session: null, profile: null, loading: true, error: '' });
export function App() {
  const [auth, setAuth] = useState<AuthState>({ session: null, profile: null, loading: true, error: '' });
  useEffect(() => {
    if (!db) { setAuth({ session: null, profile: null, loading: false, error: '' }); return; }
    let alive = true;
    let generation = 0; let lastToken:string|undefined;
    const load = async (session: Session | null) => {
      if(session&&session.access_token===lastToken)return;
      lastToken=session?.access_token;
      const current = ++generation;
      if (!session) { if (alive) setAuth({ session, profile: null, loading: false, error: '' }); return; }
      if (alive) setAuth(previous => previous.session?.user.id === session.user.id && previous.profile
        ? { ...previous, session }
        : { session, profile: null, loading: true, error: '' });
      const { data, error } = await db!.from('profiles').select('id,role').eq('id', session.user.id).single();
      if(error && current===generation)lastToken=undefined;
      if (alive && current === generation) setAuth({ session, profile: data, loading: false, error: error ? 'Your account has not been provisioned. Contact SEO PLUS.' : '' });
    };
    db.auth.getSession().then(({ data, error }) => { if (error && alive) setAuth({ session: null, profile: null, loading: false, error: message(error) }); else void load(data.session); });
    const { data: listener } = db.auth.onAuthStateChange((_event, session) => { window.setTimeout(() => { if (alive) void load(session); }, 0); });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);
  return <Auth.Provider value={auth}><Suspense fallback={<Loading/>}><Routes>
    {['/', '/features', '/about', '/contact', '/signup'].map(path =>
      <Route key={path} path={path} element={<PublicSite workspace={auth.profile ? (auth.profile.role === 'admin' ? '/admin' : auth.profile.role==='cashier'?'/cashier':'/dashboard') : undefined} />} />
    )}
    <Route path="/login" element={<Login />} /><Route path="/admin/login" element={<Login admin />} />
    <Route path="/auth/password" element={<Password />} />
    <Route element={<Guard role="cashier" />}><Route path="/cashier" element={<CashierDesk/>}/></Route>
    <Route element={<Guard role="seller" />}><Route element={<WorkspaceProvider key={auth.session?.user.id}><Shell /></WorkspaceProvider>}><Route path="/team" element={<Team/>}/><Route path="/checkout" element={<Checkout/>}/><Route path="/printer" element={<PrinterSettings/>}/><Route path="/dashboard" element={<Seller />} /><Route path="/orders" element={<Seller key="orders" ordersOnly />} /><Route path="/backup" element={<Suspense fallback={<Loading/>}><DataExport/></Suspense>}/><Route path="/inventory/reorder" element={<Suspense fallback={<Loading/>}><Reorder/></Suspense>}/><Route path="/inventory/batches" element={<Suspense fallback={<Loading/>}><Batches/></Suspense>}/><Route path="/loyalty" element={<Suspense fallback={<Loading/>}><Loyalty/></Suspense>}/><Route path="/credit-book" element={<Suspense fallback={<Loading/>}><CreditBook/></Suspense>}/><Route path="/customers" element={<Directory kind="customers" />} /><Route path="/inventory" element={<Inventory />} /><Route path="/inventory/purchases" element={<Purchases />} /><Route path="/inventory/suppliers" element={<Suppliers />} /><Route path="/inventory/activity" element={<InventoryActivity />} /><Route path="/catalogue" element={<Directory kind="catalog_items" />} /><Route path="/cash-drawer" element={<CashDrawer />} /><Route path="/expenses" element={<Expenses />} /><Route path="/reports" element={<Reports />} /><Route path="/business-settings" element={<BusinessSettings />} /><Route path="/subscription" element={<Subscription />} /></Route></Route>
    <Route element={<Guard role="admin" />}><Route element={<Shell admin />}><Route path="/admin/:section?" element={<Admin />} /></Route></Route>
    <Route path="*" element={<Navigate to={auth.profile?.role === 'admin' ? '/admin' : auth.profile?.role==='cashier'?'/cashier':'/dashboard'} replace />} />
  </Routes></Suspense></Auth.Provider>;
}
function Brand() { return <div className="brand"><div className="brand-icon"><Store size={23} /></div><div>SellerDesk <span>LK</span><small>BY SEO PLUS</small></div></div>; }


function Setup() { return <Notice>{import.meta.env.DEV?<>Workspace connection pending. Set your Supabase project URL and public key in <code>.env.local</code>, then restart the app.</>:<>Sign-in is temporarily unavailable because the service connection is not configured. Contact SEO PLUS to restore access.</>}</Notice>; }
function Guard({ role }: { role: Profile['role'] }) {
  const auth = useContext(Auth);
  if (auth.loading) return <Loading />;
  if (!configured || !auth.session) return <Navigate to={role === 'admin' ? '/admin/login' : '/login'} replace />;
  if (auth.error) return <div className="center-card"><Notice>{auth.error}</Notice><button onClick={() => void db!.auth.signOut()}>Sign out</button></div>;
  if (auth.profile?.role !== role) return <Navigate to={auth.profile?.role === 'admin' ? '/admin' : auth.profile?.role==='cashier'?'/cashier':'/dashboard'} replace />;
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
  if (auth.session && auth.profile && !reset) return <Navigate to={auth.profile.role === 'admin' ? '/admin' : auth.profile.role==='cashier'?'/cashier':'/dashboard'} replace />;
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
  return <div className="auth-page"><section className="auth-story"><Brand /><div><span className="eyebrow">LESS ADMIN. MORE BUSINESS.</span><h1>Your business.<br />A little clearer.</h1><p>Orders, customer payments, and the details that keep your day moving. All in one place.</p><div className="story-note"><ShieldCheck /><span>A separate, secure workspace<br />for every business.</span></div></div><small>Made for independent businesses in Sri Lanka.</small></section><section className="auth-form"><div className="auth-mobile-brand"><Brand /></div><div className="auth-card"><span className="eyebrow">{admin ? 'SEO PLUS · PLATFORM ADMIN' : 'WELCOME TO YOUR WORKSPACE'}</span><h2>{reset ? 'Reset your password' : admin ? 'Admin sign in' : 'Good to see you.'}</h2><p className="muted">{reset ? 'We’ll email you a link to choose a new password.' : admin ? 'Manage shops, access, and subscriptions.' : 'Sign in as a shop owner or cashier.'}</p>{!configured && <Setup />}{(error || auth.error) && <Notice>{error || auth.error}</Notice>}{success && <Notice good>{success}</Notice>}<form onSubmit={submit}><label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@yourbusiness.lk" required maxLength={254} /></label>{!reset && <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>}<button className="primary full" disabled={!configured || busy}>{busy ? 'Please wait…' : reset ? 'Send reset link' : 'Sign in'}</button></form><button className="text-button" onClick={() => { setReset(!reset); setError(''); setSuccess(''); }}>{reset ? 'Back to sign in' : 'Forgot your password?'}</button><div className="auth-footer"><p><Link to="/">← Back to home</Link></p>{admin ? <Link to="/login">Seller sign in</Link> : <><p>New here? <Link to="/signup">Sign up with SEO PLUS</Link></p><Link to="/admin/login">Platform admin sign in</Link></>}</div></div><small className="auth-bottom">SEO PLUS SellerDesk LK · Built around your business</small></section></div>;
}
function Password() {
  const auth = useContext(Auth);
  const navigate = useNavigate();
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    if (form.get('password') !== form.get('confirm')) { setError('Passwords do not match.'); return; }
    setBusy(true); setError('');
    try { const { error } = await db!.auth.updateUser({ password: String(form.get('password')) }); if (error) throw error; navigate(auth.profile?.role === 'admin' ? '/admin' : auth.profile?.role==='cashier'?'/cashier':'/dashboard', { replace: true }); }
    catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  if (auth.loading) return <Loading />;
  return <div className="center-card"><Brand /><h1>Set your password</h1>{error && <Notice>{error}</Notice>}{auth.session ? <form onSubmit={submit}><label>New password<input type="password" name="password" minLength={12} autoComplete="new-password" required /></label><label>Confirm password<input type="password" name="confirm" minLength={12} autoComplete="new-password" required /></label><p className="muted">Use at least 12 characters.</p><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button></form> : <Notice>This invitation or reset link is missing, expired, or already used. <Link to="/login">Return to sign in</Link> to request a reset link.</Notice>}</div>;
}
function Shell({ admin = false }: { admin?: boolean }) {
  const auth = useContext(Auth); const [error, setError] = useState('');
  async function logout() { const { error } = await db!.auth.signOut(); if (error) setError(message(error)); }
  return <div className="app-shell"><aside className={admin?"sidebar admin-side":"sidebar seller-side"}><Brand /><div className="workspace-tag">{admin ? 'PLATFORM WORKSPACE' : 'SELLER WORKSPACE'}</div><nav>{admin ? <AdminNav/> : <><NavLink to="/dashboard"><LayoutDashboard size={19} />Overview</NavLink><NavLink to="/checkout"><ShoppingBasket size={19}/>Quick bill</NavLink><NavLink to="/team"><UsersRound size={19}/>Employees<LockBadge tool="employees"/></NavLink><NavLink to="/printer"><Printer size={19}/>Printer</NavLink><NavLink to="/orders"><ClipboardList size={19} />Orders & payments</NavLink><NavLink to="/inventory"><Package size={19} />Inventory</NavLink><NavLink to="/loyalty"><Gift size={19}/>Loyalty</NavLink><NavLink to="/backup"><Download size={19}/>Backup &amp; Excel<LockBadge tool="backup"/></NavLink><NavLink to="/credit-book"><BookOpen size={19}/>Credit book<LockBadge tool="credit"/></NavLink><NavLink to="/customers"><ContactRound size={19} />Customers</NavLink><NavLink to="/catalogue"><Tags size={19} />Products / Services</NavLink><NavLink to="/cash-drawer"><Wallet size={19}/>Cash drawer</NavLink><NavLink to="/expenses"><Receipt size={19}/>Expenses</NavLink><NavLink to="/reports"><ChartNoAxesCombined size={19}/>Reports<LockBadge tool="profit"/></NavLink><NavLink to="/business-settings"><Building2 size={19}/>Business settings</NavLink><NavLink to="/subscription"><CreditCard size={19} />Subscription</NavLink></>}</nav><div className="sidebar-bottom">{!admin&&<div className="help-card"><CircleHelp size={19} /><strong>A little help?</strong><p>Contact SEO PLUS for account and renewal support.</p></div>}<div className="account"><span className="avatar">{admin ? 'SP' : auth.session?.user.email?.slice(0, 2).toUpperCase()}</span><div><strong>{admin ? 'Platform admin' : 'Shop owner'}</strong><small>{auth.session?.user.email}</small></div></div><button className="logout" onClick={() => void logout()}><LogOut size={17} />Sign out</button></div></aside><div className="main"><header className="topbar"><span>{admin ? 'SEO PLUS / Platform admin' : 'Your workspace'}</span><span className="topbar-date">{date(new Date().toISOString())} · Sri Lanka</span></header>{error && <Notice>{error}</Notice>}{admin?<Outlet/>:<BusinessSetupGate><Suspense fallback={<Loading/>}><Outlet/></Suspense></BusinessSetupGate>}<footer className="page-footer">SellerDesk LK <span>Thoughtfully built for your everyday business.</span></footer></div></div>;
}
function Metric({ label, value, note }: { label: string; value: string | number; note: string }) { return <div className="metric"><span>{label}</span><strong>{value}</strong><small>{note}</small></div>; }



type Summary = { today_date: string; due_today: number; overdue: number; sales_cents: number; outstanding_cents: number; order_count: number; today_orders: number; received_cents: number };
function Seller({ ordersOnly = false }: { ordersOnly?: boolean }) {
  const {shop}=useWorkspace(); const daily=useEnabled("daily"); const [orders, setOrders] = useState<Order[]>([]); const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState(''); const [loading, setLoading] = useState(true); const [page, setPage] = useState(0); const [count, setCount] = useState(0); const [query, setQuery] = useState(''); const [search, setSearch] = useState('');
  const [view,setView]=useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const dueParam=new URLSearchParams(useLocation().search).get('due');
  const [dueFilter, setDueFilter] = useState(ordersOnly && (dueParam==='today'||dueParam==='overdue')?dueParam:'');
  const [billId,setBillId]=useState('');
  const [newOrder, setNewOrder] = useState(false); const [selected, setSelected] = useState<Order | null>(null); const [notice, setNotice] = useState(''); const [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true; setLoading(true); setError('');
    async function load() {
      try {
        const s=shop;
        if (!alive || !s) return;
        if (s.suspended) { setOrders([]); setSummary(null); return; }
        const statsPromise = rpc<Summary>('seller_summary_v3');
        let request = db!.from('orders').select('id,shop_id,request_id,customer_id,customer_name,customer_phone,customer_address,created_at,total_cents,paid_cents,credit_cents,refunded_cents,discount_cents,fulfilment_status,cancelled_at,due_date,note,pos_details', { count: 'exact' }).order('created_at', { ascending: false }).range(page * 20, page * 20 + 19);
        if(view==='active')request=request.is('cancelled_at',null).neq('fulfilment_status','delivered');
        const keys=viewKeys(view);if(keys.length)request=request.is('cancelled_at',null).or(keys.map(k=>'pos_details->>'+k+'.not.is.null').join(','));
        if (dueFilter) { const stats=await statsPromise; request = request.neq('fulfilment_status', 'delivered').is('cancelled_at',null); request = dueFilter === 'today' ? request.eq('due_date', stats.today_date) : request.lt('due_date', stats.today_date); }
        if (statusFilter) request = statusFilter==='cancelled'?request.not('cancelled_at','is',null):request.eq('fulfilment_status', statusFilter).is('cancelled_at',null);
        if (search) request = request.ilike('customer_name', `%${search.replace(/[%_]/g, '')}%`);
        const [stats,result] = await Promise.all([statsPromise,request]); if (result.error) throw result.error;
        if (alive) { setOrders(result.data); setCount(result.count ?? 0); setSummary(stats); }
      } catch (error) { if (alive) setError(message(error)); } finally { if (alive) setLoading(false); }
    }
    void load(); return () => { alive = false; };
  }, [page, search, statusFilter, dueFilter, revision,view,shop?.id,shop?.suspended]);
  const writable = shop && access(shop) === 'Active';
  function saved() { setNewOrder(false); setSelected(null); setNotice('Saved to your shop.'); setRevision(v => v + 1); }
  return <main className="content"><div className="page-heading"><div><span className="eyebrow">{shop?.name ?? 'YOUR BUSINESS, AT A GLANCE'}</span><h1>{ordersOnly ? 'Orders & payments' : 'A clearer view of your day.'}</h1><p className="muted">{ordersOnly ? 'Every order. Every payment. One reliable record.' : 'Here’s where your business stands.'}</p></div><div className="bill-buttons">{writable&&<Link className="quick-link" to="/checkout"><ShoppingBasket size={18}/>Quick bill</Link>}<button disabled={!writable || loading} onClick={() => { setNotice(''); setNewOrder(true); }}><Plus size={18} />New order</button></div></div>{error && <Notice>{error}</Notice>}{notice && <Notice good>{notice}</Notice>}{shop && access(shop) !== 'Active' && <Notice>{shop.suspended ? 'Your shop is suspended. Contact SEO PLUS to restore access.' : <>Your subscription is inactive. Your existing records remain available. <Link to="/subscription">View renewal instructions</Link> to add orders and payments.</>}</Notice>}
    {!ordersOnly&&shop&&!shop.suspended&&!daily&&<Locked label="Daily summary & smart alerts"/>}
    {!ordersOnly&&shop&&!shop.suspended&&daily&&<Suspense fallback={<Loading/>}><DailyOverview key={shop.id+shop.enabled_tools?.join(',')} revision={revision}/></Suspense>}
    {loading ? <Loading /> : shop?.suspended ? null : <>{!ordersOnly && summary && <><details className="daily-archive"><summary>Shop totals & delivery filters</summary><div className="metrics"><Metric label="Sales value" value={money(summary.sales_cents)} note="After discounts and credits" /><Metric label="Payments received" value={money(summary.received_cents)} note="Customer payments less refunds" /><Metric label="Still to collect" value={money(summary.outstanding_cents)} note="Outstanding customer balances" /><Metric label="Orders today" value={summary.today_orders} note="Based on Sri Lanka time" /></div><div className="due-reminders"><button onClick={() => { setDueFilter("today"); setStatusFilter(""); setSearch(""); setQuery(""); setPage(0); }}>Due today <strong>{summary.due_today}</strong></button><button onClick={() => { setDueFilter("overdue"); setStatusFilter(""); setSearch(""); setQuery(""); setPage(0); }}>Overdue <strong>{summary.overdue}</strong></button><span>Undelivered orders · Sri Lanka dates</span></div></details><div className="subscription-strip"><div><ShieldCheck size={20} /><strong>Your workspace</strong><Status value={shop ? access(shop) : 'Expired'} /></div><span>Paid through {date(shop?.paid_until ?? null)} <Link to="/subscription">View plan <ArrowUpRight size={15} /></Link></span></div></>}
    {shop&&<PosBoard shop={shop} filter={view} change={v=>{setView(v);setPage(0);setStatusFilter('');setDueFilter('');setSearch('');setQuery('')}}/>}<section className="panel"><div className="section-heading"><div><h2>{ordersOnly ? 'Your orders' : 'Recent orders'}</h2><p className="muted">{count} {count === 1 ? 'order' : 'orders'}{search ? ' matching your search' : ' in your workspace'}</p></div><label className="order-filter">Due date<select value={dueFilter} onChange={e => { setDueFilter(e.target.value); setPage(0); }}><option value="">All dates</option><option value="today">Due today</option><option value="overdue">Overdue</option></select></label><label className="order-filter">Fulfilment<select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(0); }}><option value="">All statuses</option><option value="new">New</option><option value="preparing">Preparing</option><option value="ready">Ready</option><option value="delivered">Delivered</option><option value="cancelled">Cancelled</option></select></label><form className="search" onSubmit={e => { e.preventDefault(); setSearch(query.trim()); setPage(0); }}><input aria-label="Search by customer name" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search customers…" /><button>Search</button></form></div>{orders.length === 0 ? <Empty title={search || statusFilter || dueFilter ? 'No matching orders' : 'Your first order starts here'}>{search || statusFilter || dueFilter ? 'Try another search or filter.' : 'Add an order and its advance payment. Your totals will update automatically.'}</Empty> : <div className="table-scroll"><table><thead><tr><th>Customer / order</th><th>Date / due</th><th>Order value</th><th>Outstanding</th><th>Fulfilment</th><th>Payment</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{orders.map(order => <tr key={order.id}><td><strong>{order.customer_name}</strong><PosSummary order={order} compact/><small>#{order.id.slice(0, 8).toUpperCase()}</small></td><td>{date(order.created_at)}<small>Due: {order.due_date ? date(order.due_date + "T00:00:00+05:30") : "Not scheduled"}</small></td><td>{money(order.total_cents)}</td><td>{money(outstanding(order))}</td><td><Status value={order.cancelled_at?"Cancelled":order.fulfilment_status ?? "new"} /></td><td><Status value={refundDue(order)>0?'Refund due':outstanding(order)===0 ? 'Settled' : order.paid_cents ? 'Partial' : 'Unpaid'} /></td><td><button className="text-button" onClick={() => setSelected(order)}>View order</button></td></tr>)}</tbody></table></div>}<Pagination page={page} count={count} setPage={setPage} /></section></>}
    {newOrder && <NewOrder features={featuresFor(shop)} close={()=>setNewOrder(false)} saved={id=>{saved();setBillId(id)}}/>}{billId&&<SavedBill id={billId} close={()=>setBillId('')} slips={slipsFor(featuresFor(shop))}/>}{selected && <OrderDetail order={selected} writable={Boolean(writable)} close={() => setSelected(null)} saved={saved} />}
  </main>;
}

type DraftLine = { catalog_item_id?: string; id: string; description: string; quantity: string; price: string };
const blankLine = (): DraftLine => ({ id: crypto.randomUUID(), description: '', quantity: '1', price: '' });
function NewOrder({ features, close, saved }: { features:string[];close: () => void; saved: (id:string) => void }) {
  const [lines, setLines] = useState<DraftLine[]>([blankLine()]); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [requestId] = useState(crypto.randomUUID());
  const [scanning,setScanning]=useState(false)
  async function scan(input:HTMLInputElement){
    const code=input.value.trim()
    if(!code||scanning)return
    setScanning(true);setError('')
    try{
      const {data,error}=await db!.from('catalog_items').select('id,name,price_cents').eq('barcode',code).eq('archived',false).maybeSingle()
      if(error)throw error
      if(!data)throw new Error('No active product with this barcode.')
      const found=lines.find(line=>line.catalog_item_id===data.id)
      if(found)update(found.id,'quantity',String(Number(found.quantity)+1))
      else{
        if(lines.length>=100)throw new Error('Maximum of 100 items per order.')
        const line={...blankLine(),catalog_item_id:data.id,description:data.name,price:(data.price_cents/100).toFixed(2)}
        setLines(lines.length===1&&!lines[0].description&&!lines[0].price?[line]:[...lines,line])
      }
      input.value=''
    }catch(e){setError(message(e))}finally{setScanning(false);window.requestAnimationFrame(()=>input.focus())}
  }
  const [discount,setDiscount]=useState('0');
  const [attempted, setAttempted] = useState(false);
  const [customer, setCustomer] = useState<{ id: string; name: string; phone: string } | null>(null);
  const total = lines.reduce((sum, line) => sum + (Number(line.price) || 0) * (Number(line.quantity) || 0), 0);
  const payable=Math.max(0,total-Number(discount||0));
  const update = (id: string, key: keyof DraftLine, value: string) => setLines(lines.map(line => line.id === id ? { ...line, [key]: value } : line));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setError('');
    try {
      const payload = { p_request_id: requestId, p_discount_cents:cents(discount), p_due_date: form.get('due_date') || null, p_customer_id: customer?.id ?? null, p_customer_name: String(form.get('customer')), p_customer_phone: String(form.get('phone')), p_note: String(form.get('note')), p_lines: lines.map(line => ({ catalog_item_id: line.catalog_item_id ?? null, description: line.description, quantity: Number(line.quantity), unit_price_cents: cents(line.price) })), p_advance_cents: cents(String(form.get('advance') || '0')), p_method: String(form.get('method')) };
      const details=orderDetails(form);setAttempted(true); const id=Object.keys(details).length?await rpc<string>('create_pos_order',{...payload,p_details:details}):await rpc<string>('create_order_v5', payload); saved(id);
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <Modal title="New order" close={busy||scanning ? () => {} : close}>{error && <Notice>{error} {attempted && 'Retry keeps the same request ID. Check the order list before starting over.'}</Notice>}<form onSubmit={submit}><fieldset disabled={busy||scanning}><RecordPicker kind="customers" onSelect={record => setCustomer(record as { id: string; name: string; phone: string })} />{customer && <div className="selection-note">Selected: {customer.name}<button type="button" onClick={() => setCustomer(null)}>Use walk-in customer</button></div>}<div className="form-grid" key={customer?.id ?? "walk-in"}><label>Customer name<input name="customer" defaultValue={customer?.name ?? (features.includes('counter')?'Walk-in':'')} readOnly={Boolean(customer)} required maxLength={160} autoFocus /></label><label>Phone <span className="optional">optional</span><input name="phone" type="tel" defaultValue={customer?.phone ?? ""} readOnly={Boolean(customer)} maxLength={40} /></label></div><PosFields features={features}/><h3>Order items</h3>{features.includes('counter')&&<div className="pos-scan"><label>Barcode<input name="scan" maxLength={100} placeholder="Scan or type and press Enter" onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void scan(e.currentTarget)}}}/></label><button type="button" onClick={e=>{const input=e.currentTarget.form?.elements.namedItem('scan');if(input instanceof HTMLInputElement)void scan(input)}}>{scanning?'Looking up…':'Add by barcode'}</button></div>}<p className="muted">Choose tracked products from the catalogue to deduct stock. Custom items and services do not change inventory.</p><RecordPicker kind="catalog_items" onSelect={record => { if (lines.length >= 100) return; const item = record as { id: string; name: string; price_cents: number }; const added = { ...blankLine(), catalog_item_id: item.id, description: item.name, price: (item.price_cents / 100).toFixed(2) }; setLines(lines.length === 1 && !lines[0].description && !lines[0].price ? [added] : [...lines, added]); }} />{lines.map((line, index) => <div className="line-item" key={line.id}><label>Item {index + 1}<input value={line.description} onChange={e => update(line.id, 'description', e.target.value)} required maxLength={200} placeholder="Product or service" /></label><label>Quantity<input type="number" min="1" max="100000" step="1" value={line.quantity} onChange={e => update(line.id, 'quantity', e.target.value)} required /></label><label>Unit price · LKR<input type="number" min="0.01" step="0.01" value={line.price} onChange={e => update(line.id, 'price', e.target.value)} required /></label>{lines.length > 1 && <button className="icon-button" type="button" aria-label={`Remove item ${index + 1}`} onClick={() => setLines(lines.filter(x => x.id !== line.id))}><X size={17} /></button>}</div>)}<button type="button" className="text-button" disabled={lines.length >= 100} onClick={() => setLines([...lines, blankLine()])}><Plus size={16} />Add item</button><label>Order discount ? LKR<input type="number" min="0" step="0.01" max={Math.max(0,total-0.01)} value={discount} onChange={e=>setDiscount(e.target.value)} required/></label><div className="order-total"><span>Total after discount</span><strong>{money(Math.round(payable * 100))}</strong></div><CashHint/>{features.includes('counter')&&<button type="button" onClick={e=>{const input=e.currentTarget.form?.elements.namedItem('advance');if(input instanceof HTMLInputElement)input.value=payable.toFixed(2)}}>Pay in full · {money(Math.round(payable*100))}</button>}<div className="form-grid"><label>Advance payment · LKR<input name="advance" type="number" defaultValue="0" min="0" max={payable.toFixed(2)} step="0.01" required /></label><label>Payment method<select name="method"><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option></select></label></div><label>Fulfilment due date <span className="optional">optional ? Sri Lanka</span><input type="date" name="due_date" min="2000-01-01" max="2100-12-31" /></label><label>Notes <span className="optional">optional</span><textarea name="note" maxLength={2000} rows={2} /></label><div className="form-actions"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save order'}</button></div></fieldset></form></Modal>;
}
function OrderDetail({ order, writable, close, saved }: { order: Order; writable: boolean; close: () => void; saved: () => void }) {
  const [lines, setLines] = useState<{ id: string; description: string; quantity: number; unit_price_cents: number }[]>([]); const [payments, setPayments] = useState<Payment[]>([]);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const [requestId] = useState(crypto.randomUUID());
  useEffect(() => { let alive = true; async function load() { const [l, p] = await Promise.all([db!.from('order_lines').select('*').eq('order_id', order.id), db!.from('payments').select('*').eq('order_id', order.id).order('created_at')]); if (!alive) return; if (l.error || p.error) setError(message(l.error || p.error)); else { setLines(l.data); setPayments(p.data); } setLoading(false); } void load(); return () => { alive = false; }; }, [order.id]);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setError(''); try { await rpc('record_payment', { p_order_id: order.id, p_request_id: requestId, p_amount_cents: cents(String(form.get('amount'))), p_method: String(form.get('method')), p_reference: String(form.get('reference')) }); saved(); } catch (error) { setError(message(error)); } finally { setBusy(false); } }
  return <Modal title={`Order #${order.id.slice(0, 8).toUpperCase()}`} close={busy ? () => {} : close}><div className="detail-customer"><h3>{order.customer_name}</h3><PosSummary order={order}/><p>{order.customer_phone || 'No phone recorded'} · {date(order.created_at)}</p></div>{error && <Notice>{error}</Notice>}{loading ? <Loading /> : <><BillPrint id={order.id} slips={slipsFor([],order.pos_details)}/><div className="document-actions"><DocumentButton orderId={order.id} /><span className="muted">Open, then choose Print / Save as PDF.</span></div><DueDateEditor order={order} writable={writable&&!order.cancelled_at} saved={saved} /><OrderProgress order={order} writable={writable&&!order.cancelled_at} saved={saved} />{order.customer_address && <p className="note-text">{order.customer_address}</p>}<div className="detail-lines">{lines.map(line => <div key={line.id}><span>{line.description}<small>{line.quantity} × {money(line.unit_price_cents)}</small></span><strong>{money(line.quantity * line.unit_price_cents)}</strong></div>)}</div>{order.note && <p className="note-text">{order.note}</p>}<div className="order-total"><span>Outstanding balance</span><strong>{money(outstanding(order))}</strong></div><OrderFinance order={order} writable={writable} saved={saved}/><Suspense fallback={<Loading/>}><StockReturnPanel order={order} writable={writable} saved={saved} /></Suspense><h3>Payment history</h3>{payments.length ? payments.map(payment => <div className="payment-row" key={payment.id}><span>{payment.method === 'exchange' ? 'Exchange credit' : payment.method === 'cash' ? 'Cash' : 'Bank transfer'}<small>{date(payment.created_at)} · {payment.reference || 'No reference'}</small></span><strong>{money(payment.amount_cents)}</strong><DocumentButton orderId={order.id} paymentId={payment.id} /></div>) : <p className="muted">No payments recorded yet.</p>}{writable && !order.cancelled_at && outstanding(order)>0 && <form className="payment-form" onSubmit={submit}><h3>Record a payment</h3><fieldset disabled={busy}><div className="form-grid"><label>Amount · LKR<input name="amount" type="number" min="0.01" step="0.01" max={outstanding(order)/100} required /></label><label>Method<select name="method"><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option></select></label></div><label>Reference <span className="optional">optional</span><input name="reference" maxLength={200} /></label><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Record payment'}</button></fieldset></form>}</>}</Modal>;
}
function Subscription() {
  const [shop, setShop] = useState<Shop | null>(null); const [instructions, setInstructions] = useState(''); const [error, setError] = useState('');
  useEffect(() => { let alive = true; async function load() { const [s, settings] = await Promise.all([db!.from('shops').select('*').single(), db!.from('platform_settings').select('payment_instructions').single()]); if (!alive) return; if (s.error || settings.error) setError(message(s.error || settings.error)); else { setShop(s.data); setInstructions(settings.data.payment_instructions); } } void load(); return () => { alive = false; }; }, []);
  return <main className="content"><div className="page-heading"><div><span className="eyebrow">YOUR SELLERDESK PLAN</span><h1>A home for your business.</h1><p className="muted">Your subscription and renewal details, in one place.</p></div></div>{error && <Notice>{error}</Notice>}{shop ? <div className="subscription-grid"><section className="plan-card"><div className="section-heading"><h2>Seller plan</h2><Status value={access(shop)} /></div><div className="plan-price">{money(shop.monthly_fee_cents)}<span>/ 30 days</span></div><p>One shop. One owner. A clearer working day.</p><ul><li><Check size={17} />Order and customer payment records</li><li><Check size={17} />Secure access across your devices</li><li><Check size={17} />Read access after your plan expires</li></ul><hr /><dl><dt>Shop reference</dt><dd>{shop.reference}</dd><dt>Paid through</dt><dd>{date(shop.paid_until)}</dd></dl></section><section className="panel renewal"><h2>How to renew</h2><p className="muted">Make your bank transfer and share the payment reference with SEO PLUS. Your admin will confirm the payment and extend your access.</p><div className="instructions">{instructions}</div><p>Include <strong>{shop.reference}</strong> with your payment.</p><small>Renew early without losing paid days. A suspended account also needs the admin to restore access.</small></section></div> : !error && <Loading />}</main>;
}
