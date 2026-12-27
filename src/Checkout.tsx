import { joinNames } from './product-names';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Printer, Trash2, ShoppingBasket, Minus } from 'lucide-react';
import { RecordPicker } from './seller-tools';
import { useInventoryAccess, cleanSearch } from './inventory-common';
import { cents, money, db, rpc, message } from './lib';
import { Loading, Notice, Pagination } from './ui';
import { featuresFor, orderDetails, PosFields } from './BusinessPos';
import { BillPrint, PrinterPanel } from './Printers';
import { printTicket, loadTicket, slipsFor } from './receipt';
import { preferences } from './print-device';
import './checkout.css';

type PickLot = { code: string; expires: string; qty: number };
type Product = {
  picks?: PickLot[];
  id: string;
  name: string;
  barcode: string;
  sku: string;
  category: string;
  price_cents: number;
  track_stock: boolean;
  stock_on_hand: number;
};
async function saleable(rows: Product[]) {
  const ids = rows.filter((r) => r.track_stock).map((r) => r.id);
  if (!ids.length) return rows;
  const limits = await rpc<Record<string, { blocked: number | null; picks: PickLot[] | null }>>(
    'batch_limits',
    { p_items: ids },
  );
  return rows.map((r) => ({
    ...r,
    stock_on_hand: r.stock_on_hand - (limits[r.id]?.blocked || 0),
    picks: limits[r.id]?.picks || [],
  }));
}
function pickList(row: Product, qty: number) {
  const list: string[] = [];
  for (const lot of row.picks || []) {
    if (!qty) break;
    const take = Math.min(qty, lot.qty);
    list.push(lot.code + ' · ' + lot.expires + ' × ' + take);
    qty -= take;
  }
  if (list.length && qty) list.push('Unassigned × ' + qty);
  return list.join(' / ');
}
type Line = Product & { qty: number; manual?: boolean };
const columns = 'id,name,barcode,sku,category,price_cents,track_stock,stock_on_hand';
const amount = (v: string) => {
  try {
    return cents(v || '0');
  } catch {
    return NaN;
  }
};
type Completed = { id: string; total: number; change: number; due: number };
import type { Cashier } from './Team';
export function Checkout({ staff }: { staff?: Cashier }) {
  return staff ? (
    <Register staff={staff} shop={staff} writable loading={false} error="" />
  ) : (
    <OwnerRegister />
  );
}
function OwnerRegister() {
  const { shop, writable, loading, error } = useInventoryAccess();
  return <Register shop={shop} writable={writable} loading={loading} error={error} />;
}
function Register({
  staff,
  shop,
  writable,
  loading,
  error,
}: {
  staff?: Cashier;
  shop: { name: string; pos_type?: string; pos_features?: string[] | null } | null;
  writable: boolean;
  loading: boolean;
  error: string;
}) {
  const [tabs, setTabs] = useState(['1']),
    [active, setActive] = useState('1');
  const next = useRef(2);
  const [rev, refresh] = useState(0);
  const [pairing, pair] = useState(false);
  const [drawer, setDrawer] = useState<boolean | null>(null);
  const [locked, lock] = useState(false);
  const [dirty, mark] = useState<string[]>([]);
  useEffect(() => {
    if (!dirty.length) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    const leave = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      const link = e.target.closest('a[href],button.logout');
      if (!link || link.getAttribute('href') === '/checkout') return;
      if (!confirm('Leave checkout and discard all unsaved bills?')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('click', leave, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', leave, true);
    };
  }, [dirty]);
  useEffect(() => {
    let live = true;
    if (staff) setDrawer(staff.shift);
    else if (writable)
      void rpc<{ shift: unknown }>('cash_summary')
        .then((r) => {
          if (live) setDrawer(!!r.shift);
        })
        .catch(() => {
          if (live) setDrawer(null);
        });
    return () => {
      live = false;
    };
  }, [writable, rev, staff?.shift]);
  if (loading) return <Loading />;
  if (error) return <Notice>{error}</Notice>;
  if (!writable)
    return (
      <main className="content">
        <Notice>
          An active subscription is required for checkout. <Link to="/subscription">View subscription</Link>
        </Notice>
      </main>
    );
  function replace(id: string, add: boolean) {
    if (!add && dirty.includes(id) && !confirm('Discard the unsaved items on bill ' + id + '?')) return;
    const remaining = add ? tabs : tabs.filter((k) => k !== id);
    if (!add) mark((prev) => prev.filter((k) => k !== id));
    if (add || !remaining.length) {
      const newId = String(next.current++);
      setTabs([...remaining, newId]);
      setActive(newId);
    } else {
      setTabs(remaining);
      setActive(remaining[0]);
    }
  }
  return (
    <main className="content checkout">
      <div className="page-heading">
        <div>
          <span className="eyebrow">
            {shop?.name} · {shop?.pos_type || 'General'} POS
          </span>
          <h1>Quick bill</h1>
        </div>
        <button disabled={locked} onClick={() => pair(!pairing)}>
          <Printer size={17} />
          Printer
        </button>
      </div>
      {pairing && (
        <div className="panel settings">
          <PrinterPanel />
        </div>
      )}
      <div className="checkout-tabs">
        {tabs.map((id) => (
          <button key={id} aria-pressed={active === id} disabled={locked} onClick={() => setActive(id)}>
            Bill {id}
            {dirty.includes(id) ? ' •' : ''}
          </button>
        ))}
        <button disabled={locked || tabs.length >= 6} onClick={() => replace('', true)}>
          <Plus size={15} />
          New bill
        </button>
      </div>
      {dirty.length > 0 && (
        <small>Unsaved bills stay here until you leave checkout. Finish them before navigating away.</small>
      )}
      {tabs.map((id) => (
        <div key={id} hidden={id !== active}>
          <Sale
            staff={staff}
            features={featuresFor(shop)}
            visible={id === active}
            drawer={drawer}
            rev={rev}
            refresh={() => refresh((x) => x + 1)}
            lock={lock}
            close={() => replace(id, false)}
            mark={(changed) =>
              mark((prev) => (changed ? [...new Set([...prev, id])] : prev.filter((k) => k !== id)))
            }
          />
        </div>
      ))}
    </main>
  );
}
function Sale({
  staff,
  features,
  visible,
  drawer,
  rev,
  refresh,
  lock,
  close,
  mark,
}: {
  staff?: Cashier;
  features: string[];
  visible: boolean;
  drawer: boolean | null;
  rev: number;
  refresh: () => void;
  lock: (busy: boolean) => void;
  close: () => void;
  mark: (dirty: boolean) => void;
}) {
  const [buyer, setBuyer] = useState<{ id: string; name: string; phone: string } | null>(null);
  const [items, setItems] = useState<Product[]>([]),
    [cart, setCart] = useState<Line[]>([]);
  const [page, setPage] = useState(0),
    [count, setCount] = useState(0),
    [search, setSearch] = useState('');
  const [error, setError] = useState(''),
    [catalogError, setCatalogError] = useState(''),
    [busy, setBusy] = useState(false);
  const [discount, setDiscount] = useState(''),
    [tender, setTender] = useState(''),
    [method, setMethod] = useState('cash');
  const [manualSi, setManualSi] = useState('');
  const [manual, setManual] = useState(''),
    [price, setPrice] = useState(''),
    [opening, setOpening] = useState('0');
  const [done, finish] = useState<Completed | null>(null),
    [printNote, note] = useState('');
  const [requestId] = useState(() => crypto.randomUUID()),
    [shiftId] = useState(() => crypto.randomUUID());
  const checkout = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  function working(flag: boolean) {
    pending.current = flag;
    setBusy(flag);
    lock(flag);
  }
  useEffect(() => {
    if (visible && !done) input.current?.focus();
  }, [visible, done]);
  useEffect(() => {
    if (!visible || done) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const term = cleanSearch(search);
      async function updateProducts(rows: Product[]) {
        try {
          const available = await saleable(rows);
          if (alive) setItems(available);
        } catch (err) {
          if (alive) {
            setItems([]);
            setCatalogError(message(err));
          }
        }
      }
      if (staff) {
        const r = await db!.rpc('cashier_catalog', { p_term: term, p_page: page, p_scan: false });
        if (!alive) return;
        const products: Product[] = r.data || [];
        void updateProducts(products.slice(0, 20));
        setCount(page * 20 + products.length);
        setCatalogError(r.error?.message || '');
        return;
      }
      let query = db!
        .from('catalog_items')
        .select(columns, { count: 'exact' })
        .eq('archived', false)
        .order('name')
        .order('id');
      if (term)
        query = query.or(
          ['name', 'sku', 'barcode', 'category'].map((k) => k + '.ilike.%' + term + '%').join(','),
        );
      const r = await query.range(page * 20, page * 20 + 19);
      if (!alive) return;
      void updateProducts(r.data || []);
      setCount(r.count || 0);
      setCatalogError(r.error?.message || '');
    }, 160);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [page, search, visible, done, rev]);
  const subtotal = cart.reduce((v, row) => v + row.qty * row.price_cents, 0);
  const [reward, setReward] = useState<{ balance: number; rate: number; enabled: boolean } | null>(null);
  const [redeem, setPointsInput] = useState(''),
    [rewardError, warn] = useState('');
  useEffect(() => {
    let alive = true;
    setReward(null);
    warn('');
    if (buyer && !staff && !done)
      rpc<{ balance: number; rate: number; enabled: boolean }>('reward_summary', { p_customer: buyer.id })
        .then((r) => {
          if (alive) setReward(r);
        })
        .catch((e) => {
          if (alive) warn(message(e));
        });
    return () => {
      alive = false;
    };
  }, [buyer, staff, done, rev]);
  const points = Number(redeem);
  const limit = reward?.enabled
    ? Math.max(0, Math.min(reward.balance, Math.floor((subtotal - amount(discount) - 1) / 100)))
    : 0;
  const total = subtotal - amount(discount) - points * 100;
  const received = tender ? amount(tender) : total;
  const due = Math.max(0, total - received),
    change = Math.max(0, received - total);
  const needsDrawer = method === 'cash' && received > 0 && drawer === false;
  function changeCart(rows: Line[]) {
    setCart(rows);
    mark(!!rows.length);
    setError('');
  }
  function quantity(line: Line, qty: number) {
    if (!Number.isInteger(qty) || qty < 0 || qty > 100000 || (line.track_stock && qty > line.stock_on_hand)) {
      setError('Check available stock and enter a whole quantity.');
      return;
    }
    changeCart(
      qty === 0
        ? cart.filter((row) => row.id !== line.id)
        : cart.map((row) => (row.id === line.id ? { ...row, qty } : row)),
    );
  }
  function add(product: Product, custom = false) {
    const found = cart.find((row) => row.id === product.id);
    if (found) quantity(found, found.qty + 1);
    else if (cart.length >= 100) setError('A bill can have up to 100 lines.');
    else if (product.track_stock && product.stock_on_hand < 1) setError('This product is out of stock.');
    else changeCart([...cart, { ...product, qty: 1, manual: custom }]);
  }
  async function scan() {
    const code = search.trim();
    if (!code || pending.current) return;
    working(true);
    try {
      const r = staff
        ? await db!.rpc('cashier_catalog', { p_term: code, p_page: 0, p_scan: true }).maybeSingle<Product>()
        : await db!
            .from('catalog_items')
            .select(columns)
            .eq('archived', false)
            .eq('barcode', code)
            .maybeSingle();
      if (r.error) throw r.error;
      if (!r.data) throw new Error('Barcode not found. Choose a search result or add a custom item.');
      add((await saleable([r.data]))[0]);
      setSearch('');
      setPage(0);
    } catch (e) {
      setError(message(e));
    } finally {
      working(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }
  async function startShift() {
    if (pending.current) return;
    working(true);
    setError('');
    try {
      await rpc('manage_cash', {
        p_action: 'open',
        p_amount_cents: cents(opening),
        p_reason: 'Checkout opening cash',
        p_shift_id: null,
        p_request_id: shiftId,
      });
    } catch (e) {
      setError(message(e));
    } finally {
      working(false);
      refresh();
    }
  }
  async function pay(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending.current || done || !cart.length) return;
    const form = new FormData(e.currentTarget);
    const print = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'print';
    working(true);
    setError('');
    try {
      if (
        !Number.isSafeInteger(total) ||
        total <= 0 ||
        !Number.isSafeInteger(received) ||
        received < 0 ||
        (method !== 'cash' && change > 0)
      )
        throw new Error('Check the discount and received amount.');
      const name = String(form.get('buyer') || '').trim();
      if (!Number.isSafeInteger(points) || points < 0 || points > limit)
        throw Error('Check the points balance and bill total.');
      if (due && !name) {
        const field = checkout.current?.querySelector<HTMLInputElement>('[name=buyer]');
        const section = field?.closest('details');
        if (section) section.open = true;
        requestAnimationFrame(() => field?.focus());
        throw new Error('Enter a customer name for an unpaid balance.');
      }
      const details = orderDetails(form);
      if (received > 0) details.payment = method === 'cash' ? 'Cash' : 'Bank transfer';
      if (method === 'cash' && received > 0) {
        details.cashGiven = money(received);
        details.cashChange = money(change);
      }
      if (staff && !staff.credit && due) throw Error('Full payment required.');
      const id = await rpc<string>(staff ? 'cashier_sale' : points ? 'reward_sale' : 'create_pos_order', {
        ...(points ? { p_points: points } : {}),
        p_request_id: requestId,
        p_customer_id: buyer?.id ?? null,
        p_customer_name: name || 'Walk-in',
        p_customer_phone: String(form.get('phone') || '').trim(),
        p_note: String(form.get('note') || '').trim(),
        p_due_date: form.get('due') || null,
        p_discount_cents: amount(discount),
        p_method: method,
        p_advance_cents: Math.min(received, total),
        p_details: details,
        p_lines: cart.map((row) => ({
          catalog_item_id: row.manual ? null : row.id,
          description: row.name,
          quantity: row.qty,
          unit_price_cents: row.price_cents,
        })),
      });
      finish({ id, total, change, due });
      mark(false);
      refresh();
      if (print) {
        note('Preparing print…');
        try {
          await printTicket(await loadTicket(id, 'bill'));
          note(preferences().mode === 'system' ? 'Print dialog requested.' : 'Bill sent to printer.');
        } catch (e) {
          setError('Bill saved. Printing failed. ' + message(e));
          note('');
        }
      }
    } catch (e) {
      setError(message(e));
      refresh();
    } finally {
      working(false);
    }
  }
  if (done)
    return (
      <section className="panel settings sale-done">
        <span className="eyebrow">BILL SAVED · #{done.id.slice(0, 8).toUpperCase()}</span>
        <h2>{money(done.total)}</h2>
        <p>
          {done.due ? 'Balance due ' + money(done.due) : 'Paid in full'} · Change {money(done.change)}
        </p>
        {error && <Notice>{error}</Notice>}
        {printNote && <p>{printNote}</p>}
        {!busy && (
          <>
            <BillPrint id={done.id} slips={slipsFor(features)} />
            <button onClick={close}>Continue to next bill</button>
          </>
        )}
      </section>
    );
  return (
    <fieldset disabled={busy} className="checkout-grid">
      <section className="catalog-side">
        <div className="scan-row">
          <input
            ref={input}
            aria-label="Search or scan barcode"
            type="search"
            placeholder="English, සිංහල, SKU or barcode"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void scan();
              }
            }}
          />
          <button onClick={() => void scan()}>Add barcode</button>
        </div>
        <details
          style={staff && !staff.custom_items ? { display: 'none' } : undefined}
          className="pos-fields"
        >
          <summary>Custom item or service</summary>
          <div className="custom-row">
            <input
              placeholder="Item name (English)"
              aria-label="Item name"
              maxLength={200}
              value={manual}
              onChange={(e) => setManual(e.target.value)}
            />
            <input
              aria-label="Item name (සිංහල)"
              lang="si"
              placeholder="භාණ්ඩයේ නම"
              maxLength={200}
              value={manualSi}
              onChange={(e) => setManualSi(e.target.value)}
            />
            <input
              aria-label="Custom price"
              placeholder="Price · LKR"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
            <button
              disabled={(!manual.trim() && !manualSi.trim()) || !(amount(price) > 0) || cart.length >= 100}
              onClick={() => {
                let name;
                try {
                  name = joinNames(manual, manualSi);
                } catch (e) {
                  setError(message(e));
                  return;
                }
                add(
                  {
                    id: crypto.randomUUID(),
                    name,
                    price_cents: amount(price),
                    track_stock: false,
                    stock_on_hand: 0,
                    category: '',
                    sku: '',
                    barcode: '',
                  },
                  true,
                );
                setManual('');
                setManualSi('');
                setPrice('');
              }}
            >
              Add item
            </button>
          </div>
        </details>
        {catalogError && <Notice>{catalogError}</Notice>}
        <div className="sale-products">
          {items.map((p) => (
            <button key={p.id} disabled={p.track_stock && p.stock_on_hand < 1} onClick={() => add(p)}>
              <small>
                {p.category || p.sku || 'Item'} {p.track_stock ? ' · ' + p.stock_on_hand + ' left' : ''}
                {p.picks?.[0] && <span style={{ display: 'block' }}>Exp {p.picks[0].expires}</span>}
              </small>
              <strong>{p.name}</strong>
              <span>
                {money(p.price_cents)} <Plus size={15} />
              </span>
            </button>
          ))}
        </div>
        {!items.length && <p className="muted">No products shown. Search again or add a custom item.</p>}
        <Pagination count={count} page={page} setPage={setPage} />
      </section>
      <form
        ref={checkout}
        className="sale-cart panel"
        onSubmit={pay}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
        }}
      >
        <div className="cart-line">
          <h2>
            <ShoppingBasket size={20} /> Current bill ({cart.length})
          </h2>
          <button type="button" onClick={close}>
            Discard
          </button>
        </div>
        {cart.map((row) => (
          <div key={row.id} className="cart-item">
            <div className="cart-line">
              <div>
                <strong>{row.name}</strong>
                {!!row.picks?.length && (
                  <small style={{ display: 'block', overflowWrap: 'anywhere' }}>
                    Pick {pickList(row, row.qty)}
                  </small>
                )}
              </div>
              <strong>{money(row.qty * row.price_cents)}</strong>
            </div>
            <div className="cart-line">
              <small>{money(row.price_cents)} each</small>
              <div className="stepper">
                <button
                  type="button"
                  disabled={row.qty <= 1}
                  aria-label="Decrease quantity"
                  onClick={() => quantity(row, row.qty - 1)}
                >
                  <Minus size={15} />
                </button>
                <input
                  key={row.qty}
                  aria-label={'Quantity ' + row.name}
                  type="number"
                  min="1"
                  max={row.track_stock ? row.stock_on_hand : 100000}
                  required
                  defaultValue={row.qty}
                  onBlur={(e) => {
                    const q = Number(e.target.value);
                    if (e.target.validity.valid && q > 0) quantity(row, q);
                    else e.target.value = String(row.qty);
                  }}
                />
                <button
                  type="button"
                  aria-label="Increase quantity"
                  onClick={() => quantity(row, row.qty + 1)}
                >
                  <Plus size={15} />
                </button>
                <button type="button" aria-label={'Remove ' + row.name} onClick={() => quantity(row, 0)}>
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
          </div>
        ))}
        {!cart.length && <p className="muted">Tap an item or scan its barcode to begin.</p>}
        <PosFields features={features} />
        <details
          style={staff && !staff.custom_items ? { display: 'none' } : undefined}
          className="pos-fields"
        >
          <summary>Customer, cashier, notes &amp; due date</summary>
          {!staff &&
            (buyer ? (
              <button
                type="button"
                onClick={() => {
                  setBuyer(null);
                  setPointsInput('');
                  setTender('');
                }}
              >
                Unlink customer
              </button>
            ) : (
              <>
                <RecordPicker kind="customers" onSelect={setBuyer} />
                <small>Choose a saved customer to group their bills in Credit book.</small>
              </>
            ))}
          <label>
            Cashier name on bill
            <input
              name="pos_cashier"
              maxLength={60}
              placeholder="Optional"
              disabled={!!staff}
              defaultValue={staff?.cashier}
            />
          </label>
          <label>
            Customer name
            <input
              key={buyer?.id}
              readOnly={!!buyer}
              defaultValue={buyer?.name ?? ''}
              name="buyer"
              maxLength={160}
              placeholder="Walk-in"
            />
          </label>
          <label>
            Phone
            <input
              key={buyer?.id}
              readOnly={!!buyer}
              defaultValue={buyer?.phone ?? ''}
              name="phone"
              type="tel"
              maxLength={40}
            />
          </label>
          <label>
            Due date
            <input type="date" name="due" />
          </label>
          <label>
            Notes
            <textarea name="note" maxLength={2000} />
          </label>
        </details>
        <div className="form-grid">
          <label>
            Discount · LKR
            <input
              type="number"
              step=".01"
              min="0"
              placeholder="0"
              disabled={!!staff && !staff.discounts}
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </label>
          <label>
            Payment
            <select
              value={method}
              onChange={(e) => {
                setMethod(e.target.value);
                setTender('');
              }}
            >
              <option value="cash">Cash</option>
              <option value="bank_transfer">Bank transfer</option>
            </select>
          </label>
        </div>
        {buyer && rewardError && <Notice>{rewardError}</Notice>}
        {buyer && (reward?.enabled || redeem) && (
          <div className="panel padded">
            <strong>
              {buyer.name} · {reward?.balance ?? '…'} points
            </strong>
            <label>
              Use points · LKR 1 each
              <input
                type="number"
                min="0"
                max={limit}
                step="1"
                value={redeem}
                placeholder={'Up to ' + limit}
                onChange={(e) => {
                  setPointsInput(e.target.value);
                  setTender('');
                }}
              />
            </label>
            {points > 0 && <small>Reward discount · {money(points * 100)}</small>}
            {reward?.enabled && (
              <small>
                {' '}
                · Earn {Math.floor(Math.max(0, Math.min(total, received)) / (reward.rate * 100))} points on
                this payment
              </small>
            )}
            {points > limit && <Notice>Reduce points to {limit} or less.</Notice>}
          </div>
        )}
        <div className="order-total">
          <span>Total</span>
          <strong>{money(Math.max(0, total))}</strong>
        </div>
        <label>
          Received · LKR (blank = exact total)
          <input
            value={tender}
            type="number"
            min="0"
            step=".01"
            placeholder={(Math.max(0, total) / 100).toFixed(2)}
            onChange={(e) => setTender(e.target.value)}
          />
        </label>
        <div className="cart-line">
          <button type="button" onClick={() => setTender('')}>
            Exact
          </button>
          <button
            disabled={!!staff && !staff.credit}
            type="button"
            onClick={() => {
              setTender('0');
              const field = checkout.current?.querySelector<HTMLInputElement>('[name=buyer]');
              const section = field?.closest('details');
              if (section) section.open = true;
              field?.focus();
            }}
          >
            Unpaid
          </button>
          <strong>{due ? 'Due ' + money(due) : 'Change ' + money(change)}</strong>
        </div>
        {needsDrawer && staff && (
          <Notice>Ask the owner to open the cash drawer. Access refreshes every 30 seconds.</Notice>
        )}
        {needsDrawer && !staff && (
          <div className="open-drawer">
            <label>
              Opening cash · LKR
              <input
                type="number"
                min="0"
                step=".01"
                value={opening}
                onChange={(e) => setOpening(e.target.value)}
              />
            </label>
            <button type="button" onClick={() => void startShift()}>
              Open drawer
            </button>
          </div>
        )}
        {error && <Notice>{error}</Notice>}
        <div className="cart-line">
          <button disabled={!cart.length || needsDrawer || total <= 0} type="submit" value="save">
            Save bill
          </button>
          <button
            disabled={!cart.length || needsDrawer || total <= 0}
            className="primary"
            type="submit"
            value="print"
          >
            <Printer size={17} />
            Save &amp; print
          </button>
        </div>
      </form>
      {cart.length > 0 && (
        <button
          type="button"
          className="bill-jump"
          onClick={() => checkout.current?.scrollIntoView({ block: 'end' })}
        >
          <ShoppingBasket size={17} />
          {cart.reduce((n, line) => n + line.qty, 0)} · {money(Math.max(0, total))} · Checkout ↓
        </button>
      )}
    </fieldset>
  );
}
