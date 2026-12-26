import {joinNames,productNames} from './product-names';
import {outstanding} from './pos';
import {cleanSearch} from './inventory-common';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { access, cents, date, db, message, money, rpc, type Order, type Shop } from './lib';
import { Empty, Loading, Modal, Notice, Pagination, Status } from './ui';
import './seller-tools.css';

type Kind = 'customers' | 'catalog_items';
type RecordRow = { track_stock: boolean; stock_on_hand: number; low_stock_threshold: number; id: string; name: string; phone: string; address: string; kind: 'product' | 'service'; price_cents: number; archived: boolean; version: number };
const titleFor = (kind: Kind) => kind === 'customers' ? 'Customers' : 'Products / Services';
const safeSearch = (value: string) => value.replace(/[%_]/g, '').trim();
const explain = (error: unknown) => {
  const text = message(error);
  return /schema cache|does not exist/.test(text) ? 'This feature needs the seller-tools database update. Ask your platform administrator to finish setup.' : text;
};

export function Directory({ kind }: { kind: Kind }) {
  const [shop, setShop] = useState<Shop | null>(null);
  const [rows, setRows] = useState<RecordRow[]>([]);
  const [count, setCount] = useState(0), [page, setPage] = useState(0);
  const [query, setQuery] = useState(''), [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<RecordRow | 'new' | null>(null), [history, setHistory] = useState<RecordRow | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => { setPage(0); setQuery(''); setSearch(''); setArchived(false); setEditing(null); setHistory(null); setNotice(''); }, [kind]);
  useEffect(() => {
    let alive = true; setLoading(true); setError(''); setRows([]);
    async function load() {
      try {
        const s = await db!.from('shops').select('*').single(); if (s.error) throw s.error;
        if (!alive) return; setShop(s.data);
        if (s.data.suspended) return;
        let request = db!.from(kind).select('*', { count: 'exact' }).eq('archived', archived).order('name').order('id').range(page * 20, page * 20 + 19);
        if (search) request = request.ilike('name', `%${safeSearch(search)}%`);
        const r = await request; if (r.error) throw r.error;
        if (alive) { setRows(r.data); setCount(r.count ?? 0); }
      } catch (e) { if (alive) setError(explain(e)); } finally { if (alive) setLoading(false); }
    }
    void load(); return () => { alive = false; };
  }, [kind, page, search, archived, revision]);
  const writable = !!shop && access(shop) === 'Active';
  return <main className="content">
    <div className="page-heading"><div><span className="eyebrow">YOUR BUSINESS DIRECTORY</span><h1>{titleFor(kind)}</h1><p className="muted">{kind === 'customers' ? 'Keep customer details and their order history together.' : 'Save your products and services for faster order entry.'}</p></div><button className="primary" disabled={!writable || loading || !!error} onClick={() => setEditing('new')}><Plus size={18} />{kind === 'customers' ? 'Add customer' : 'Add product / service'}</button></div>
    {error && <Notice>{error}</Notice>}{notice && <Notice good>{notice}</Notice>}
    {shop && !writable && <Notice>{shop.suspended ? 'Your shop is suspended. Business records are unavailable.' : <>Your subscription is inactive. You can view records but cannot change them. <Link to="/subscription">Renew your plan</Link>.</>}</Notice>}
    {loading ? <Loading /> : !shop?.suspended && !error && <section className="panel"><div className="section-heading"><div><h2>{archived ? 'Archived records' : 'Active records'}</h2><p className="muted">{count} records</p></div><div className="directory-controls"><label className="checkbox"><input type="checkbox" checked={archived} onChange={e => { setArchived(e.target.checked); setPage(0); }} />Show archived</label><form className="search" onSubmit={e => { e.preventDefault(); setSearch(query); setPage(0); }}><input aria-label="Search by name" placeholder={kind==="customers"?"Search by name…":"English or සිංහල…"} value={query} onChange={e => setQuery(e.target.value)} /><button>Search</button></form></div></div>
      {!rows.length ? <Empty title="No records here yet">{search ? 'Try a different name.' : `Add your first ${kind === 'customers' ? 'customer' : 'product or service'} to get started.`}</Empty> : <div className="table-scroll"><table><thead><tr><th>Name</th><th>{kind === 'customers' ? 'Contact' : 'Type'}</th><th>{kind === 'customers' ? 'Address' : 'Price'}</th><th>Actions</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><strong>{row.name}</strong></td><td>{kind === 'customers' ? row.phone || '—' : row.kind}</td><td className="wrap-cell">{kind === 'customers' ? row.address || '—' : money(row.price_cents)}</td><td><div className="table-actions">{kind === 'customers' && <button onClick={() => setHistory(row)}>Order history</button>}<button disabled={!writable} onClick={() => setEditing(row)}>Edit</button></div></td></tr>)}</tbody></table></div>}
      <Pagination page={page} count={count} setPage={setPage} /></section>}
    {editing && <RecordEditor key={`${kind}-${editing === 'new' ? 'new' : editing.id}`} kind={kind} record={editing === 'new' ? null : editing} close={() => setEditing(null)} saved={() => { setEditing(null); setNotice('Saved to your shop.'); setRevision(v => v + 1); }} />}
    {history && <CustomerHistory customer={history} close={() => setHistory(null)} />}
  </main>;
}

export function RecordEditor({ kind, record, close, saved }: { kind: Kind; record: Omit<RecordRow,'phone'|'address'> & Partial<Pick<RecordRow,'phone'|'address'>> | null; close: () => void; saved: () => void }) {
  const names=productNames(record?.name);
  const [id] = useState(record?.id ?? crypto.randomUUID());
  const [itemKind, setItemKind] = useState(record?.kind ?? 'product');
  const [tracking, setTracking] = useState(record?.track_stock ?? false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true); setError('');
    try {
      const common = { p_id: id, p_version: record?.version ?? 0, p_name: kind==='customers'?String(f.get('name')).trim():joinNames(String(f.get('name')),String(f.get('name_si'))), p_archived: f.get('archived') === 'on' };
      if (kind === 'customers') await rpc('save_customer', { ...common, p_phone: String(f.get('phone')).trim(), p_address: String(f.get('address')).trim() });
      else await rpc('save_catalog_item_v2', { ...common, p_track_stock: itemKind === 'product' && tracking, p_low_stock_threshold: Number(f.get('threshold') || 5), p_kind: itemKind, p_price_cents: cents(String(f.get('price'))) });
      saved();
    } catch (e) { setError(explain(e)); } finally { setBusy(false); }
  }
  return <Modal title={`${record ? 'Edit' : 'Add'} ${kind === 'customers' ? 'customer' : 'product / service'}`} close={busy ? () => {} : close}>{error && <Notice>{error}</Notice>}<form onSubmit={submit}><fieldset disabled={busy}>
    {kind==='customers'?<label>Name<input name="name" defaultValue={record?.name} required maxLength={160} autoFocus /></label>:<>
    <div className="form-grid">
      <label>Name (English)<input name="name" defaultValue={names.en} maxLength={200} placeholder="White sugar" autoFocus /></label>
      <label>Name (සිංහල)<input name="name_si" lang="si" defaultValue={names.si} maxLength={200} placeholder="සුදු සීනි" /></label>
    </div>
    <p className="muted">Enter one or both names. Both are searchable and share the same stock. Up to 197 characters combined for two names.</p></>}
    {kind === 'customers' ? <><label>Phone <span className="optional">optional</span><input name="phone" type="tel" maxLength={40} defaultValue={record?.phone} /></label><label>Address <span className="optional">optional</span><textarea name="address" rows={3} maxLength={1000} defaultValue={record?.address} /></label></> : <div className="form-grid"><label>Type<select name="kind" value={itemKind} onChange={e => { setItemKind(e.target.value as 'product' | 'service'); if (e.target.value === 'service') setTracking(false); }} disabled={record?.track_stock}><option value="product">Product</option><option value="service">Service</option></select></label><label>Price · LKR<input name="price" type="number" min="0.01" max="100000000" step="0.01" defaultValue={record ? (record.price_cents / 100).toFixed(2) : ''} required /></label></div>}
    {kind === "catalog_items" && itemKind === "product" && <><label className="checkbox"><input type="checkbox" checked={tracking} disabled={record?.track_stock} onChange={e => setTracking(e.target.checked)} />Track inventory for this product</label>{tracking && <label>Low-stock alert level<input name="threshold" type="number" min="0" max="100000000" step="1" defaultValue={record?.low_stock_threshold ?? 5} required /></label>}<p className="muted">After saving, open Inventory to add opening stock. Once enabled, tracking stays on to preserve the stock ledger.</p></>}
    {record && <><label className="checkbox"><input name="archived" type="checkbox" defaultChecked={record.archived} />Archive this record</label><p className="muted">Archived records cannot be selected for new orders. Existing orders stay unchanged. Uncheck to restore.</p></>}
    <div className="form-actions"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
  </fieldset></form></Modal>;
}

function CustomerHistory({ customer, close }: { customer: RecordRow; close: () => void }) {
  const [orders, setOrders] = useState<Order[]>([]), [page, setPage] = useState(0), [count, setCount] = useState(0), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  useEffect(() => { let alive = true; setLoading(true); void db!.from('orders').select('*', { count: 'exact' }).eq('customer_id', customer.id).order('created_at', { ascending: false }).order('id').range(page * 20, page * 20 + 19).then(r => { if (!alive) return; if (r.error) setError(explain(r.error)); else { setOrders(r.data); setCount(r.count ?? 0); } setLoading(false); }); return () => { alive = false; }; }, [customer.id, page]);
  return <Modal title={`${customer.name} · Order history`} close={close}><p className="muted">Orders linked to this customer. Older walk-in orders are not linked automatically.</p>{error && <Notice>{error}</Notice>}{loading ? <Loading /> : orders.length ? <><div className="table-scroll"><table><thead><tr><th>Order / date</th><th>Status</th><th>Total</th><th>Outstanding</th></tr></thead><tbody>{orders.map(o => <tr key={o.id}><td>#{o.id.slice(0, 8).toUpperCase()}<small>{date(o.created_at)}</small></td><td><Status value={o.cancelled_at?'Cancelled':o.fulfilment_status ?? 'new'} /></td><td>{money(o.total_cents)}</td><td>{money(outstanding(o))}</td></tr>)}</tbody></table></div><Pagination page={page} count={count} setPage={setPage} /></> : <Empty title="No linked orders yet">Select this customer when creating an order.</Empty>}</Modal>;
}

export function RecordPicker({ kind, onSelect }: { kind: Kind; onSelect: (row: RecordRow) => void }) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [page, setPage] = useState(0), [count, setCount] = useState(0), [rows, setRows] = useState<RecordRow[]>([]), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!open) return; let alive = true; setLoading(true); setError(''); setRows([]);
    const timer = window.setTimeout(() => { let request = db!.from(kind).select('*', { count: 'exact' }).eq('archived', false).order('name').order('id').range(page * 20, page * 20 + 19); if (query) { const term=cleanSearch(query); request = kind==='catalog_items'?request.or(`name.ilike.%${term}%,sku.ilike.%${term}%,barcode.ilike.%${term}%`):request.ilike('name', `%${safeSearch(query)}%`); } void request.then(r => { if (!alive) return; if (r.error) setError(explain(r.error)); else { setRows(r.data); setCount(r.count ?? 0); } setLoading(false); }); }, 200);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [kind, open, query, page]);
  return <div className="record-picker"><button type="button" onClick={() => setOpen(!open)} aria-expanded={open}><Search size={16} />{kind === 'customers' ? 'Choose saved customer' : 'Add from products / services'}</button>{open && <div className="picker-results"><input aria-label={`Search ${titleFor(kind)}`} placeholder={kind==="customers"?"Search by name…":"English or සිංහල…"} value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} />{error && <Notice>{error}</Notice>}{loading ? <p role="status">Searching…</p> : rows.length ? <>{rows.map(row => <button className="picker-option" key={row.id} type="button" disabled={kind === "catalog_items" && row.track_stock && row.stock_on_hand === 0} onClick={() => { onSelect(row); setOpen(false); }}><span>{row.name}<small>{kind === 'customers' ? row.phone : `${row.kind}${row.track_stock ? ' ? ' + row.stock_on_hand + ' available' : ' ? stock not tracked'}`}</small></span>{kind === 'catalog_items' && <strong>{money(row.price_cents)}</strong>}</button>)}<div className="picker-pages"><button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><span>{page + 1} / {Math.max(1, Math.ceil(count / 20))}</span><button type="button" disabled={(page + 1) * 20 >= count} onClick={() => setPage(page + 1)}>Next</button></div></> : <p className="muted">No matching records. Add records from {titleFor(kind)}, or enter a custom order below.</p>}</div>}</div>;
}

const steps = ['new', 'preparing', 'ready', 'delivered'];
export function OrderProgress({ order, writable, saved }: { order: Order; writable: boolean; saved: () => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [requestId] = useState(crypto.randomUUID());
  const [events, setEvents] = useState<{ id: string; previous_status: string; new_status: string; created_at: string }[]>([]);
  const current = order.fulfilment_status, next = current ? steps[steps.indexOf(current) + 1] : undefined;
  useEffect(() => { let alive = true; void db!.from('order_status_events').select('*').eq('order_id', order.id).order('created_at').then(r => { if (!alive) return; if (r.error) setError(explain(r.error)); else setEvents(r.data); }); return () => { alive = false; }; }, [order.id]);
  async function advance() {
    setBusy(true); setError('');
    try { await rpc('advance_order_status', { p_order_id: order.id, p_expected_status: current, p_status: next, p_request_id: requestId }); saved(); }
    catch (e) { setError(explain(e)); } finally { setBusy(false); }
  }
  return <section className="order-progress"><h3>Fulfilment status</h3>{error && <Notice>{error}</Notice>}<ol className="status-steps">{steps.map((step, i) => <li key={step} className={current && i <= steps.indexOf(current) ? 'reached' : ''} aria-current={current === step ? 'step' : undefined}>{step}</li>)}</ol><p className="muted">Tracks the work separately from payments. Delivered orders can still have an outstanding balance.</p>{next && <button type="button" disabled={!writable || busy} onClick={() => void advance()}>{busy ? 'Saving…' : `Mark as ${next}`}</button>}{events.length > 0 && <details><summary>Status history</summary>{events.map(event => <p key={event.id}>{event.previous_status} → {event.new_status}<small>{new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' }).format(new Date(event.created_at))}</small></p>)}</details>}</section>;
}
