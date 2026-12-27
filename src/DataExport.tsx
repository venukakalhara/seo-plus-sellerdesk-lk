import { useState, useRef, useEffect } from 'react';
import { FileSpreadsheet, Download } from 'lucide-react';
import { useInventoryAccess } from './inventory-common';
import { db } from './lib';
import { Loading, Notice } from './ui';
import { collect, sections, workbook } from './business-export';

export default function DataExport() {
  const { shop, error, loading } = useInventoryAccess();
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState({ good: false, text: '' });
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => active.current?.abort();
  }, []);
  if (loading) return <Loading />;
  if (!shop || shop.suspended)
    return (
      <main className="content">
        <Notice>{error || 'Owner access required.'}</Notice>
      </main>
    );
  async function download(format: 'xlsx' | 'json') {
    if (!shop || busy || active.current) return;
    const controller = (active.current = new AbortController());
    const { id, name, reference, owner_id } = shop;
    const verify = async () => {
      const { data } = await db!.auth.getSession();
      if (!owner_id || data.session?.user.id !== owner_id) throw Error('Please sign in as the shop owner.');
      const check = await db!
        .from('shops')
        .select('id,owner_id,suspended,enabled_tools')
        .eq('id', id)
        .single();
      if (
        check.error ||
        check.data.owner_id !== owner_id ||
        check.data.suspended ||
        !check.data.enabled_tools?.includes('backup')
      )
        throw Error('Could not verify owner access.');
    };
    setBusy('Checking access…');
    setResult({ text: '', good: false });
    try {
      await verify();
      const started = new Date().toISOString();
      const records = await collect(id, async ({ table, title, columns }, after) => {
        setBusy('Reading ' + title + '…');
        let q = db!.from(table).select(columns.join(','), { count: 'exact' }).eq('shop_id', id);
        if (after) q = q.gt('id', after);
        const { data, error, count } = await q.order('id').limit(500).abortSignal(controller.signal);
        return { data: data as unknown as import('./business-export').RecordsByTable[string], count, error };
      });
      setBusy('Preparing file…');
      const counts = Object.fromEntries(Object.entries(records).map(([k, v]) => [k, v.length]));
      const blob =
        format === 'json'
          ? new Blob(
              [
                JSON.stringify({
                  version: 1,
                  shop: { id, name, reference },
                  started,
                  completed: new Date().toISOString(),
                  money: 'integer cents (LKR)',
                  counts,
                  records,
                }),
              ],
              { type: 'application/json' },
            )
          : await (
              await import('write-excel-file/browser')
            )
              .default(workbook(name, started, records))
              .toBlob();
      await verify();
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'SellerDesk-' + reference + '-' + started.replaceAll(':', '-') + '.' + format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      setResult({
        text:
          'Download started · ' +
          Object.values(counts)
            .reduce((a, b) => a + b, 0)
            .toLocaleString() +
          ' records across ' +
          sections.length +
          ' tables.',
        good: true,
      });
    } catch (e) {
      setResult({ text: e instanceof Error ? e.message : 'Download failed. Try again.', good: false });
    } finally {
      active.current = null;
      setBusy('');
    }
  }
  return (
    <main className="content">
      <div className="page-heading">
        <div>
          <div className="eyebrow">{shop.name}</div>
          <h1>Backup &amp; Excel</h1>
          <p>
            Download all available records from the tables below. For consistent records, export after closing
            the till.
          </p>
        </div>
      </div>
      <div style={{ display: 'grid', gap: 18 }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,290px),1fr))',
            gap: 18,
          }}
        >
          <section className="panel padded">
            <FileSpreadsheet />
            <h2>Excel workbook</h2>
            <p>
              Filter individual sheets, compare payments and review expenses in LKR. Times are in Sri Lanka
              time.
            </p>
            <button className="primary" disabled={!!busy} onClick={() => download('xlsx')}>
              Download Excel
            </button>
          </section>
          <section className="panel padded">
            <Download />
            <h2>JSON backup</h2>
            <p>
              Keep the original IDs, timestamps and amounts in cents for your records. This file cannot
              restore the app.
            </p>
            <button className="secondary" disabled={!!busy} onClick={() => download('json')}>
              Download JSON
            </button>
          </section>
        </div>
        {busy ? (
          <div role="status">{busy}</div>
        ) : (
          result.text && <Notice good={result.good}>{result.text}</Notice>
        )}
        <section className="panel padded">
          <h2>Included in both files</h2>
          <p>{sections.map((s) => s.title).join(' · ')}</p>
          <p>
            Includes archived items, cancelled sales and voided expenses. Excludes accounts, settings, loyalty
            and batch history.
          </p>
        </section>
        <Notice>
          These files contain customer and financial details. They are unencrypted. Store them in a private,
          secure location.
        </Notice>
      </div>
    </main>
  );
}
