import { useState, useMemo, useEffect } from 'react';
import type { StockItem } from './inventory-common';
import { InventoryPicker } from './inventory-operations';
import { Modal, Notice } from './ui';
import { money, db, message, rpc } from './lib';
import { printedName, billLanguage, productNames, type BillLanguage } from './product-names';
import {
  labelBatches,
  availableCopies,
  type BatchLimits,
  type LabelBatch,
  formats,
  labelCanvas,
  rasterLabel,
  labelPages,
  type Format,
} from './label-layout';
import { preferences, transmit } from './print-device';
import { printDocument } from './receipt';

type LabelItem = Pick<StockItem, 'id' | 'barcode' | 'name' | 'price_cents' | 'track_stock'>;
type Job = { item: LabelItem; count: number; batch?: LabelBatch };
async function loadBatches(ids: string[]) {
  const limits: BatchLimits = {};
  for (let offset = 0; offset < ids.length; offset += 100) {
    Object.assign(
      limits,
      await rpc<BatchLimits>('batch_limits', { p_items: ids.slice(offset, offset + 100) }),
    );
  }
  return limits;
}
export default function BarcodeLabels({
  initialBatch,
  item,
  shop,
  close,
}: {
  item: LabelItem;
  initialBatch?: LabelBatch;
  shop: string;
  close: () => void;
}) {
  const { mode, paper } = preferences();
  const [format, setFormat] = useState<Format>(paper);
  const [language, setLanguage] = useState(billLanguage);
  const [price, setPrice] = useState(true),
    [brand, setBrand] = useState(true);
  const [direct, setDirect] = useState(false);
  const [skip, setSkip] = useState(0);
  const [items, setItems] = useState<Job[]>([{ item, count: 1, batch: initialBatch }]);
  const [limits, setLimits] = useState<BatchLimits>({}),
    [lotError, setLotError] = useState(''),
    [loading, setLoading] = useState(true);
  const ids = items
    .filter((x) => x.item.track_stock)
    .map((x) => x.item.id)
    .join(',');
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLotError('');
    loadBatches(ids ? ids.split(',') : [])
      .then((data) => {
        if (alive) setLimits(data);
      })
      .catch((err) => {
        if (alive) {
          setLimits({});
          setLotError(message(err));
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [ids]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [status, setStatus] = useState('');
  const total = items.reduce((sum, x) => sum + x.count, 0);
  const previews = useMemo(
    () =>
      items.map(({ item: p, batch }) => {
        try {
          const names = productNames(p.name);
          const name =
            language === 'both' && names.en && names.si
              ? names.en + '\n' + names.si
              : printedName(p.name, language);
          const canvas = labelCanvas(
            format,
            p.barcode,
            brand ? shop : '',
            name,
            price ? money(p.price_cents) : '',
            batch,
          );
          return { canvas, url: canvas.toDataURL() };
        } catch (e) {
          return { error: message(e) };
        }
      }),
    [items, language, brand, shop, format, price],
  );
  const invalid =
    items.some(
      (x, i) =>
        (x.batch && x.count > availableCopies(limits, x.item.id, x.batch)) ||
        !previews[i].canvas ||
        !Number.isInteger(x.count) ||
        x.count < 1,
    ) || total > 200;
  async function print() {
    if (invalid || busy || loading) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await db!
        .from('catalog_items')
        .select('id,barcode,name,price_cents,archived')
        .in(
          'id',
          items.map((x) => x.item.id),
        );
      if (result.error) throw result.error;
      for (const { item: p } of items) {
        const current = result.data.find((x) => x.id === p.id);
        if (
          !current ||
          current.archived ||
          current.barcode !== p.barcode ||
          current.name !== p.name ||
          current.price_cents !== p.price_cents
        )
          throw Error('Product details changed. Refresh Inventory before printing.');
      }
      const jobs = items.filter((x) => x.batch);
      if (jobs.length) {
        const fresh = await loadBatches(ids.split(','));
        setLimits(fresh);
        for (const x of jobs)
          if (availableCopies(fresh, x.item.id, x.batch!) < x.count)
            throw Error(
              'Batch changed, expired or has insufficient units. Check the batch and copies before printing.',
            );
      }
      if (direct) {
        const packets = items.flatMap(({ count }, i) => Array(count).fill(rasterLabel(previews[i].canvas!)));
        await transmit(mode, [new Uint8Array([27, 64]), ...packets, new Uint8Array([10, 10, 10])]);
        setStatus('Labels sent. Check the paper before printing again.');
      } else {
        const images = items.flatMap(({ count }, i) => Array(count).fill(previews[i].url));
        await printDocument(labelPages(format, images, skip), 'Barcode labels', true);
        setStatus('Print dialog requested.');
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Barcode labels" close={busy ? () => {} : close}>
      <fieldset
        disabled={busy}
        onChange={() => {
          setStatus('');
          setError('');
        }}
      >
        <div className="form-grid">
          <label>
            Label size
            <select
              value={format}
              onChange={(e) => {
                setFormat(e.target.value as Format);
                setDirect(false);
              }}
            >
              {Object.entries(formats).map(([key, value]) => (
                <option key={key} value={key}>
                  {value.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Product language
            <select value={language} onChange={(e) => setLanguage(e.target.value as BillLanguage)}>
              <option value="en">English</option>
              <option value="si">සිංහල</option>
              <option value="both">English + සිංහල</option>
            </select>
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={brand} onChange={(e) => setBrand(e.target.checked)} />
            Shop name
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={price} onChange={(e) => setPrice(e.target.checked)} />
            Selling price
          </label>
        </div>
        {format === 'A4' && (
          <label>
            Used positions on first sheet
            <select value={skip} onChange={(e) => setSkip(Number(e.target.value))}>
              {Array.from({ length: 24 }, (_, i) => (
                <option key={i}>{i}</option>
              ))}
            </select>
          </label>
        )}
        {mode !== 'system' && format === paper && format !== 'A4' && (
          <label className="checkbox">
            <input type="checkbox" checked={direct} onChange={(e) => setDirect(e.target.checked)} />
            Send directly to connected {mode === 'ble' ? 'Bluetooth LE' : 'serial'} ESC/POS printer
          </label>
        )}
        <p className="muted">
          {direct
            ? 'Continuous rolls only. Test one label first.'
            : 'Use System print / PDF at 100% scale with matching paper, no margins and headers off.'}{' '}
          {format === 'A4' ? '64 × 33 mm, 2 mm gaps, 7 mm left and 8 mm top.' : ''}
        </p>
        {lotError && <Notice>Batch lookup unavailable. {lotError}</Notice>}
        {items.map(({ item: p, count, batch }, i) => {
          const choices = labelBatches(limits, p.id);
          const selected = batch
            ? choices.findIndex((x) => x.code === batch.code && x.expires === batch.expires)
            : -1;
          const available = batch ? availableCopies(limits, p.id, batch) : 200;
          return (
            <div
              key={p.id}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 16,
                borderTop: '1px solid #ddd',
                padding: '14px 0',
              }}
            >
              <div style={{ flex: '1 1 210px', minWidth: 0 }}>
                {previews[i].canvas ? (
                  <img
                    alt={'Label for ' + p.name}
                    src={previews[i].url}
                    style={{ width: '100%', maxWidth: 320, display: 'block', border: '1px solid #ccc' }}
                  />
                ) : (
                  <Notice>
                    {p.name} · {previews[i].error}
                  </Notice>
                )}
              </div>
              {p.track_stock && (
                <div style={{ flex: '1 1 200px', minWidth: 0, maxWidth: '100%' }}>
                  <label>
                    Batch &amp; expiry
                    <select
                      disabled={loading}
                      value={batch && selected < 0 ? '-2' : String(selected)}
                      onChange={(e) => {
                        const pick = choices[Number(e.target.value)];
                        setItems(items.map((x, j) => (j === i ? { ...x, batch: pick, count: 1 } : x)));
                      }}
                    >
                      <option value="-1">Product only</option>
                      {batch && selected < 0 && (
                        <option value="-2" disabled>
                          {loading ? 'Checking…' : 'Batch unavailable'}
                        </option>
                      )}
                      {choices.map((x, k) => (
                        <option key={k} value={k}>
                          {x.code} · {x.expires} · {x.qty} units
                        </option>
                      ))}
                    </select>
                  </label>
                  {batch && available > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setItems(
                          items.map((x, j) =>
                            i === j ? { ...x, count: Math.min(available, 200 - total + count) } : x,
                          ),
                        )
                      }
                      disabled={total - count >= 200}
                    >
                      Use available ({Math.min(available, Math.max(0, 200 - total + count))})
                    </button>
                  )}
                  {!loading && batch && count > available && (
                    <Notice>Only {available} units available for this batch.</Notice>
                  )}
                  {!loading && !batch && (
                    <small>
                      {choices.length
                        ? 'Select a batch to include LOT and EXP.'
                        : 'No saleable dated batches.'}
                    </small>
                  )}
                </div>
              )}
              <label style={{ width: 94 }}>
                Copies
                <input
                  type="number"
                  min={1}
                  max={Math.min(available, 200)}
                  step={1}
                  value={count || ''}
                  onChange={(e) =>
                    setItems(items.map((x, j) => (j === i ? { ...x, count: Number(e.target.value) } : x)))
                  }
                />
              </label>
              {items.length > 1 && (
                <button onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove</button>
              )}
            </div>
          );
        })}
        <InventoryPicker
          table="catalog_items"
          onSelect={(row) => {
            setError('');
            setStatus('');
            if (!('barcode' in row) || !row.barcode) {
              setError('Save a barcode in Details / cost for ' + row.name + ' first.');
              return;
            }
            setItems(
              items.some((x) => x.item.id === row.id)
                ? items.map((x) => (x.item.id === row.id ? { ...x, count: x.count + 1 } : x))
                : [...items, { item: row, count: 1 }],
            );
          }}
        />
        {!loading && invalid && (
          <Notice>Check each label and enter whole copies, up to 200 labels per job.</Notice>
        )}
        {error && <Notice>{error}</Notice>}
        {status && <Notice good>{status}</Notice>}
        <div className="form-actions">
          <button onClick={close}>Close</button>
          <button className="primary" disabled={invalid || busy || loading} onClick={() => void print()}>
            {busy ? 'Preparing…' : 'Print labels (' + total + ')'}
          </button>
        </div>
      </fieldset>
    </Modal>
  );
}
