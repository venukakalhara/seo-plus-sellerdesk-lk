import { useEffect, useState } from 'react';
import { db } from './lib';
import { Notice, Pagination } from './ui';

export type SellerRequest = { pos_type: string; id: string; name: string; email: string; created_at: string };

export function SellerRequests({ review }: { review: (request: SellerRequest) => void }) {
  const [rows, setRows] = useState<SellerRequest[]>([]);
  const [count, setCount] = useState<number>();
  const [page, setPage] = useState(0);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = () => setReload((n) => n + 1);

  useEffect(() => {
    let alive = true,
      running = false;
    async function load() {
      if (running) return;
      running = true;
      const { data, count, error } = await db!
        .from('seller_requests')
        .select('id,name,email,created_at,pos_type', { count: 'exact' })
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
        .order('id')
        .range(page * 20, page * 20 + 19);
      running = false;
      if (!alive) return;
      if (error) {
        setError('Could not refresh seller requests. Please retry.');
        return;
      }
      if (page > 0 && !data.length) {
        setPage(0);
        return;
      }
      setError('');
      setRows(data);
      setCount(count ?? 0);
    }
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 15000);
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [page, reload]);

  async function dismiss(row: SellerRequest) {
    if (!window.confirm('Dismiss the request from ' + row.email + '?')) return;
    setBusy(true);
    const { error } = await db!
      .from('seller_requests')
      .update({ status: 'dismissed' })
      .eq('id', row.id)
      .eq('status', 'pending');
    setBusy(false);
    if (error) setError('Could not dismiss this request.');
    else refresh();
  }
  return (
    <section className="panel" style={{ marginBottom: 24 }}>
      <div className="section-heading">
        <div>
          <h2>Sign-up requests {count !== undefined && '(' + count + ')'}</h2>
          <p className="muted">Review new sellers before sending an invitation. Updates every 15 seconds.</p>
        </div>
        <button onClick={refresh}>Refresh</button>
      </div>
      {error && <Notice>{error}</Notice>}
      {rows.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Business</th>
                <th>Received · Sri Lanka</th>
                <th>Review</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <strong>{row.name}</strong>
                    <small>{row.pos_type} POS</small>
                    <small>{row.email}</small>
                  </td>
                  <td>
                    {new Date(row.created_at).toLocaleString('en-GB', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      timeZone: 'Asia/Colombo',
                    })}
                  </td>
                  <td>
                    <div className="table-actions">
                      <button className="primary" disabled={busy} onClick={() => review(row)}>
                        Review &amp; invite
                      </button>
                      <button disabled={busy} onClick={() => void dismiss(row)}>
                        Dismiss
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        !error && (
          <p className="muted padded">{count === undefined ? 'Loading requests…' : 'No pending requests.'}</p>
        )
      )}
      <Pagination page={page} count={count ?? 0} setPage={setPage} />
    </section>
  );
}
