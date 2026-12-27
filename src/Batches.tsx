import { useLocation } from 'react-router-dom';
import { lazy, Suspense, useState, useEffect, type FormEvent } from 'react';
import { InventoryNav, useInventoryAccess } from './inventory-common';
import { db, rpc, message } from './lib';
import { Loading, Modal, Notice, Pagination } from './ui';
import './batches.css';
const BarcodeLabels = lazy(() => import('./BarcodeLabels'));
type Lot = {
  item: string;
  id: string | null;
  code: string | null;
  name: string;
  sku: string;
  barcode: string;
  qty: number;
  expires: string | null;
  reference: string | null;
  status: string;
};
type Report = { today: string; totals: Record<string, number>; count: number; rows: Lot[] };
const filters = ['All', 'Expired', 'Due soon', 'Held', 'Current', 'Unassigned'];
function BatchForm({
  lot: l,
  remove,
  close,
  saved,
}: {
  lot: Lot;
  remove: boolean;
  close: () => void;
  saved: () => void;
}) {
  const [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [request] = useState(() => crypto.randomUUID());
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    lock(true);
    fail('');
    try {
      await rpc('manage_batch', {
        p_item: l.item,
        p_lot: l.id,
        p_action: remove ? 'remove' : 'assign',
        p_qty: Number(f.get('qty')),
        p_code: f.get('batch'),
        p_expiry: f.get('expiry'),
        p_reason: String(f.get('reason')).trim(),
        p_request: request,
      });
      saved();
    } catch (e) {
      fail(message(e));
      lock(false);
    }
  }
  return (
    <Modal
      title={remove ? 'Write off stock' : 'Assign batch'}
      close={() => {
        if (!busy) close();
      }}
    >
      <form onSubmit={submit}>
        <fieldset disabled={busy} className="lot-form">
          <strong>
            {l.name} · {l.code || l.status} · {l.qty} units
          </strong>
          {remove ? (
            <Notice>
              Only write off goods physically removed from stock. This reduces inventory and does not record a
              supplier refund.
            </Notice>
          ) : (
            <>
              <p>Use the printed product label. This moves existing units without adding stock.</p>
              <label>
                Batch number
                <input required name="batch" maxLength={64} defaultValue={l.expires ? l.code || '' : ''} />
              </label>
              <label>
                Expiry date
                <input type="date" name="expiry" required defaultValue={l.expires || ''} />
              </label>
            </>
          )}
          <label>
            Units
            <input
              type="number"
              min="1"
              max={l.qty}
              step="1"
              required
              name="qty"
              defaultValue={remove ? '' : l.qty}
            />
          </label>
          <label>
            Reason
            <input name="reason" required maxLength={180} />
          </label>
          <label className="checkbox">
            <input required type="checkbox" />
            {remove ? 'I removed these units.' : 'I verified the label and quantity.'}
          </label>
          {error && <Notice>{error}</Notice>}
          <button className="primary">
            {busy ? 'Saving…' : remove ? 'Confirm write-off' : 'Save batch'}
          </button>
        </fieldset>
      </form>
    </Modal>
  );
}
export default function Batches() {
  const status = new URLSearchParams(useLocation().search).get('status') || 'All';
  const { shop, writable, error: shopError } = useInventoryAccess();
  const [labels, setLabels] = useState<{
    item: { id: string; barcode: string; price_cents: number; name: string; track_stock: boolean };
    batch: { code: string; expires: string; qty: number };
  } | null>(null);
  const [getting, setGetting] = useState(false);
  async function printLot(l: Lot) {
    if (!l.code || !l.expires || getting) return;
    setGetting(true);
    fail('');
    try {
      const { data, error } = await db!
        .from('catalog_items')
        .select('id,barcode,name,price_cents,track_stock')
        .eq('id', l.item)
        .eq('archived', false)
        .single();
      if (error) throw error;
      if (!data.barcode || !data.track_stock)
        throw Error('Check the saved barcode and stock tracking in Inventory.');
      setLabels({ item: data, batch: { code: l.code, expires: l.expires, qty: l.qty } });
    } catch (e) {
      fail(message(e));
    } finally {
      setGetting(false);
    }
  }
  const [report, set] = useState<Report | null>(null),
    [search, find] = useState(''),
    [filter, choose] = useState(filters.includes(status) ? status : 'All'),
    [page, move] = useState(0),
    [rev, reload] = useState(0);
  const [error, fail] = useState(''),
    [dialog, edit] = useState<{ lot: Lot; remove: boolean } | null>(null),
    [success, notify] = useState('');
  useEffect(() => {
    let alive = true;
    fail('');
    set(null);
    const timer = setTimeout(
      () => {
        rpc<Report>('batch_report', { p_filter: filter, p_search: search, p_page: page })
          .then((r) => {
            if (!alive) return;
            if (page && page * 20 >= r.count) move(0);
            else set(r);
          })
          .catch((e) => {
            if (alive) fail(message(e));
          });
      },
      search ? 220 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [page, rev, search, filter]);
  return (
    <main className="content">
      <InventoryNav />
      <div className="page-heading">
        <div>
          <h1>Batches &amp; expiry</h1>
          <p>Stock by expiry date · Sri Lanka {report?.today}</p>
        </div>
        <button onClick={() => reload(rev + 1)}>Refresh</button>
      </div>
      <div className="lot-filters">
        {filters.map((f) => (
          <button
            key={f}
            aria-pressed={filter === f}
            onClick={() => {
              move(0);
              choose(f);
              notify('');
            }}
          >
            {f}
            {f !== 'All' && <strong>{report ? report.totals[f] || 0 : '…'}</strong>}
          </button>
        ))}
      </div>
      <p>
        Counts show units across the shop. Due soon includes today and the next 30 days. Expired and held
        units are blocked at checkout.
      </p>
      <p>Check labels on unassigned stock. It remains available for sale after dated batches.</p>
      <input
        type="search"
        aria-label="Search batches"
        placeholder="Product, SKU, barcode, batch or purchase"
        value={search}
        onChange={(e) => {
          find(e.target.value);
          move(0);
          notify('');
        }}
      />
      {success && <Notice good>{success}</Notice>}
      {(error || shopError) && <Notice>{error || shopError}</Notice>}
      {!report && !error && <Loading />}
      {report && (
        <section className="panel padded" style={{ marginTop: 18 }}>
          <h2>
            {report.count} stock {report.count === 1 ? 'group' : 'groups'}
          </h2>
          {!report.count && (
            <p>
              No matching stock. Enter batch details when receiving a purchase or select Unassigned to label
              existing units.
            </p>
          )}
          {report.rows.map((l) => (
            <div className="lot-row" key={l.id || l.item}>
              <div>
                <strong>{l.name}</strong>
                <small>
                  {l.sku || l.barcode} {l.reference}
                </small>
              </div>
              <div>
                {l.code || 'No batch'}
                <small>{l.expires || 'No expiry recorded'}</small>
              </div>
              <div>
                <strong>{l.qty} units</strong>
                <small className={['Expired', 'Held'].includes(l.status) ? 'lot-alert' : ''}>
                  {l.status}
                </small>
              </div>
              {writable && (
                <div className="lot-actions">
                  {l.expires &&
                    l.code &&
                    ['Current', 'Due soon'].includes(l.status) &&
                    (l.barcode ? (
                      <button disabled={getting} onClick={() => void printLot(l)}>
                        Print labels
                      </button>
                    ) : (
                      <small>Add barcode in Inventory</small>
                    ))}
                  <button onClick={() => edit({ lot: l, remove: false })}>
                    {l.expires ? 'Correct label' : 'Assign batch'}
                  </button>
                  {l.id && <button onClick={() => edit({ lot: l, remove: true })}>Write off</button>}
                </div>
              )}
            </div>
          ))}
          <Pagination page={page} count={report.count} setPage={move} />
        </section>
      )}
      {labels && shop && (
        <Suspense fallback={<Loading />}>
          <BarcodeLabels
            item={labels.item}
            initialBatch={labels.batch}
            shop={shop.name}
            close={() => setLabels(null)}
          />
        </Suspense>
      )}
      {dialog && (
        <BatchForm
          {...dialog}
          close={() => edit(null)}
          saved={() => {
            notify(dialog.remove ? 'Stock written off.' : 'Batch saved. Stock total unchanged.');
            edit(null);
            reload(rev + 1);
          }}
        />
      )}
    </main>
  );
}
