import { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { InventoryNav, useInventoryAccess } from './inventory-common';
import { NewPurchase, type PurchaseDraft } from './inventory-operations';
import { rpc, message, money, date } from './lib';
import { Loading, Notice, Pagination } from './ui';
import './reorder.css';

type Product = {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  category: string;
  physical: number;
  available: number;
  blocked: number;
  incoming: number;
  sold: number;
  threshold: number;
  target: number;
  qty: number;
  supplier: string | null;
  supplier_id: string | null;
  cost: number | null;
  last_received: string | null;
};
type Report = { count: number; units: number; estimate: number; missing: number; rows: Product[] };
export default function Reorder() {
  const { writable, error: shopError } = useInventoryAccess();
  const [days, cover] = useState(14),
    [filter, choose] = useState(
      new URLSearchParams(useLocation().search).get('filter') === 'out' ? 'out' : 'need',
    ),
    [search, find] = useState(''),
    [page, move] = useState(0),
    [revision, refresh] = useState(0);
  const [data, show] = useState<Report | null>(null),
    [error, fail] = useState(''),
    [draft, review] = useState<PurchaseDraft | null>(null),
    [saved, notify] = useState(false);
  useEffect(() => {
    let alive = true;
    fail('');
    show(null);
    const timer = setTimeout(
      () => {
        rpc<Report>('reorder_report', { p_days: days, p_filter: filter, p_search: search, p_page: page })
          .then((r) => {
            if (!alive) return;
            if (page && page * 20 >= r.count) move(0);
            else show(r);
          })
          .catch((e) => {
            if (alive) fail(message(e));
          });
      },
      search ? 240 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [days, filter, search, page, revision]);
  function reset() {
    notify(false);
    move(0);
    show(null);
    refresh((v) => v + 1);
  }
  const groups = new Map<string, Product[]>();
  for (const p of data?.rows || []) {
    const key = p.supplier_id || 'unknown';
    const group = groups.get(key) || [];
    group.push(p);
    groups.set(key, group);
  }
  function prepare(rows: Product[]) {
    const p = rows[0];
    review({
      supplier: p.supplier_id && p.supplier ? { id: p.supplier_id, name: p.supplier } : null,
      lines: rows.map((x) => ({
        item: { id: x.id, name: x.name },
        quantity: String(Math.min(1000000, x.qty)),
        cost: x.cost === null ? '' : (x.cost / 100).toFixed(2),
      })),
    });
  }
  return (
    <main className="content reorder">
      <InventoryNav />
      <div className="page-heading">
        <div>
          <h1>Reorder suggestions</h1>
          <p>Plan your next purchase from recent sales and stock already on order.</p>
        </div>
        <button onClick={reset}>Refresh</button>
      </div>
      <div className="ro-tools">
        <label>
          Search
          <input
            type="search"
            maxLength={160}
            value={search}
            placeholder="Product, code, category or supplier"
            onChange={(e) => {
              find(e.target.value);
              reset();
            }}
          />
        </label>
        <label>
          Stock cover
          <select
            value={days}
            onChange={(e) => {
              cover(Number(e.target.value));
              reset();
            }}
          >
            {[7, 14, 30, 60].map((n) => (
              <option key={n} value={n}>
                {n} days
              </option>
            ))}
          </select>
        </label>
        <label>
          Show
          <select
            value={filter}
            onChange={(e) => {
              choose(e.target.value);
              reset();
            }}
          >
            <option value="need">Needs reorder</option>
            <option value="out">Out of stock &amp; needed</option>
            <option value="unknown">Needs a supplier</option>
            <option value="all">All tracked products</option>
          </select>
        </label>
      </div>
      {saved && (
        <Notice good>
          Purchase created. <Link to="/inventory/purchases">View purchases</Link>
        </Notice>
      )}
      {(error || shopError) && <Notice>{error || shopError}</Notice>}
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="ro-totals">
            {[
              ['Matching products', data.count],
              ['Units to order', data.units],
              [data.missing ? 'Known costs only' : 'Estimated cost', money(data.estimate)],
            ].map(([label, v]) => (
              <div key={label}>
                {label}
                <strong>{v}</strong>
              </div>
            ))}
          </div>
          {data.missing > 0 && (
            <Notice>
              Missing unit costs for {data.missing} suggested products. Enter them during review.
            </Notice>
          )}
          <details className="ro-help">
            <summary>How are quantities calculated?</summary>
            <p>
              Target stock is the higher of one unit above the low-stock limit or {days} days of demand
              rounded up. Demand uses the last 30 Sri Lanka calendar days of sales, excluding cancellations
              and returned units.
            </p>
            <p>
              Subtract saleable units and outstanding deliveries from the target. Expired and held batches are
              excluded. Check dates on unassigned stock and goods nearing expiry before ordering.
            </p>
            <p>
              Supplier and cost come from the latest receipt from an active supplier. Without one, the
              estimate uses average cost when known. Review the current price and lead time before creating a
              purchase. Each line is limited to 1,000,000 units per order.
            </p>
          </details>
          {!data.count && (
            <section className="panel padded">
              <h2>No matching products</h2>
              <p>Choose All tracked products or clear your search to check stock levels.</p>
            </section>
          )}
          {[...groups.entries()].map(([key, rows]) => {
            const needed = rows.filter((x) => x.qty > 0);
            return (
              <section key={key} className="panel padded ro-group">
                <div className="ro-head">
                  <div>
                    <small>Suggested supplier</small>
                    <h2>{rows[0].supplier || 'Choose a supplier during review'}</h2>
                  </div>
                  {needed.length > 0 && (
                    <button className="primary" disabled={!writable} onClick={() => prepare(needed)}>
                      Review purchase ({needed.length})
                    </button>
                  )}
                </div>
                {rows.map((x) => (
                  <div className="ro-line" key={x.id}>
                    <div>
                      <strong>{x.name}</strong>
                      <small>{[x.sku || x.barcode, x.category].filter(Boolean).join(' · ')}</small>
                      <small>
                        {x.sold} sold in 30 days · Limit {x.threshold}
                      </small>
                    </div>
                    <div>
                      <small>Available</small>
                      <strong>{x.available}</strong>
                      {x.blocked > 0 && <small>{x.blocked} blocked</small>}
                    </div>
                    <div>
                      <small>Incoming</small>
                      <strong>{x.incoming}</strong>
                    </div>
                    <div>
                      <small>Target</small>
                      <strong>{x.target}</strong>
                    </div>
                    <div>
                      <small>Unit cost</small>
                      <strong>{x.cost === null ? 'Enter cost' : money(x.cost)}</strong>
                      <small>
                        {x.last_received ? date(x.last_received) : x.cost !== null ? 'Average cost' : ''}
                      </small>
                    </div>
                    <div className="ro-qty">
                      <small>Order</small>
                      <strong>{x.qty}</strong>
                    </div>
                  </div>
                ))}
              </section>
            );
          })}
          {data.count > 20 && (
            <small>
              Each purchase draft includes the suggested items for that supplier on this page only.
            </small>
          )}
          <Pagination count={data.count} page={page} setPage={move} />
        </>
      )}
      {draft && (
        <NewPurchase
          draft={draft}
          close={() => review(null)}
          saved={() => {
            review(null);
            reset();
            notify(true);
          }}
        />
      )}
    </main>
  );
}
