import { useState, useEffect, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { RecordPicker } from './seller-tools';
import { useInventoryAccess } from './inventory-common';
import { rpc, message, money, date } from './lib';
import { Loading, Notice, Pagination } from './ui';
type Member = { id: string; name: string; phone: string };
type Summary = {
  rate: number;
  enabled: boolean;
  balance: number;
  count: number;
  history: {
    order_id: string;
    created_at: string;
    rate: number;
    spent: number;
    earned: number;
    restored: number;
  }[];
};
export default function Loyalty() {
  const { writable, error: accessError } = useInventoryAccess();
  const [member, pick] = useState<Member | null>(null),
    [page, move] = useState(0),
    [rev, reload] = useState(0);
  const [summary, set] = useState<Summary | null>(null),
    [error, fail] = useState(''),
    [busy, lock] = useState(false),
    [saved, notify] = useState(false);
  useEffect(() => {
    let alive = true;
    set(null);
    fail('');
    rpc<Summary>('reward_summary', { p_customer: member?.id ?? null, p_page: page })
      .then((data) => {
        if (alive) set(data);
      })
      .catch((e) => {
        if (alive) fail(message(e));
      });
    return () => {
      alive = false;
    };
  }, [member, page, rev]);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    lock(true);
    notify(false);
    fail('');
    try {
      await rpc('configure_rewards', { p_enabled: form.has('enabled'), p_rate: Number(form.get('rate')) });
      notify(true);
      reload((n) => n + 1);
    } catch (e) {
      fail(message(e));
    } finally {
      lock(false);
    }
  }
  return (
    <main className="content">
      <div className="page-heading">
        <div>
          <h1>Customer loyalty</h1>
          <p>Reward repeat purchases with points on saved customer bills.</p>
        </div>
        <Link to="/checkout">Quick bill →</Link>
      </div>
      {saved && <Notice good>Reward settings saved.</Notice>}
      {(error || accessError) && <Notice>{error || accessError}</Notice>}
      {!summary && !error && <Loading />}
      {summary && (
        <div
          style={{
            display: 'grid',
            gap: 20,
            gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,360px),1fr))',
            alignItems: 'start',
          }}
        >
          <section className="panel padded">
            <h2>Reward settings · {summary.enabled ? 'On' : 'Off'}</h2>
            <form onSubmit={save}>
              <fieldset
                disabled={!writable || busy}
                style={{ display: 'grid', gap: 16, border: 0, padding: 0, margin: '16px 0' }}
              >
                <label className="checkbox">
                  <input type="checkbox" name="enabled" defaultChecked={summary.enabled} />
                  Enable loyalty for new bills and redemptions
                </label>
                <label>
                  Spend per point · LKR
                  <input
                    type="number"
                    name="rate"
                    defaultValue={summary.rate}
                    min="1"
                    max="1000000"
                    step="1"
                    required
                  />
                </label>
                <small>
                  Every point gives LKR 1 off. Each bill earns whole points on the amount paid after
                  discounts.
                </small>
                <button className="primary">{busy ? 'Saving…' : 'Save settings'}</button>
              </fieldset>
            </form>
            <p>
              In Quick bill, choose a saved customer to earn or spend points. Each bill must have a positive
              total.
            </p>
            <p>
              Rate changes apply to new bills. Pausing stops new enrolments and spending. Existing bills still
              reflect payments and returns.
            </p>
            <p>
              Credits reduce eligible spend. A full credit or cancellation restores redeemed points. If
              previously earned points have already been spent, new earnings cover the shortfall first.
            </p>
          </section>
          <section className="panel padded" style={{ minWidth: 0 }}>
            <h2>Customer points</h2>
            <RecordPicker
              kind="customers"
              onSelect={(m) => {
                pick(m);
                move(0);
                notify(false);
              }}
            />
            {!member ? (
              <p>Choose a saved customer to see their balance and bill history.</p>
            ) : (
              <>
                <div
                  style={{
                    padding: '18px',
                    background: '#eef5ea',
                    borderRadius: 12,
                    margin: '16px 0',
                    overflowWrap: 'anywhere',
                  }}
                >
                  <strong>
                    {member.name} · {member.phone}
                  </strong>
                  <h2>{summary.balance} points</h2>
                  {summary.enabled
                    ? money(Math.max(0, summary.balance) * 100) + ' available'
                    : 'Redemptions paused'}
                </div>
                <h3>Bill history</h3>
                {!summary.count && <p>No eligible bills yet.</p>}
                {summary.history.map((h) => (
                  <div key={h.order_id} style={{ padding: '12px 0', borderTop: '1px solid #dce6df' }}>
                    <strong>
                      #{h.order_id.slice(0, 8).toUpperCase()} · {date(h.created_at)}
                    </strong>
                    <div>
                      Earned +{h.earned} · Used −{h.spent} · Restored +{h.restored}
                    </div>
                    <small>LKR {h.rate} per point</small>
                  </div>
                ))}
                <Pagination page={page} count={summary.count} setPage={move} />
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
