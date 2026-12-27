import { useEffect, useState, type FormEvent } from 'react';
import { db, message, rpc, money } from './lib';
import { Notice, Loading } from './ui';
import { useWorkspace } from './Workspace';
import { Checkout } from './Checkout';
import { BillPrint } from './Printers';

type Member = {
  id: string;
  name: string;
  email: string;
  active: boolean;
  credit: boolean;
  discounts: boolean;
  custom_items: boolean;
};
export type Cashier = {
  cashier: string;
  shift: boolean;
  pos_type: string;
  pos_features: string[] | null;
} & Pick<Member, 'name' | 'credit' | 'discounts' | 'custom_items'>;
export function Team() {
  const limit = useWorkspace().shop?.cashier_limit ?? 0;
  const [ready, setReady] = useState(false);
  const [staff, list] = useState<Member[]>([]),
    [error, fail] = useState(''),
    [notice, tell] = useState(''),
    [busy, setBusy] = useState(false);
  const used = staff.filter((m) => m.active).length;
  const full = used >= limit;
  async function load() {
    setReady(false);
    const { data, error } = await db!.from('cashiers').select('*').order('created_at', { ascending: false });
    if (error) fail(message(error));
    else {
      list(data);
      setReady(true);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function save(e: FormEvent<HTMLFormElement>, member?: Member) {
    e.preventDefault();
    const form = e.currentTarget,
      f = new FormData(form);
    setBusy(true);
    fail('');
    tell('');
    try {
      if (member) {
        await rpc('set_cashier', {
          p_id: member.id,
          p_active: f.has('active'),
          p_credit: f.has('credit'),
          p_discounts: f.has('discounts'),
          p_custom: f.has('custom_items'),
        });
        tell('Permissions saved for ' + member.name + '.');
      } else {
        if (!ready || full) throw Error('No cashier seats available.');
        const email = String(f.get('email')).trim();
        const { data, error } = await db!.functions.invoke('invite-seller', {
          body: { name: String(f.get('name')).trim(), email, cashier: true },
        });
        if (error) {
          if (error.context instanceof Response)
            throw Error((await error.context.json()).error || error.message);
          throw error;
        }
        if (!data?.cashier) throw Error('Cashier invitation not confirmed. Check the employee list.');
        tell(
          'Invitation sent to ' +
            email +
            '. They can set a password from the email and sign in on the regular login page.',
        );
        form.reset();
      }
      await load();
    } catch (e) {
      fail(message(e));
      await load();
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="content">
      <div className="page-heading">
        <div>
          <span className="eyebrow">SHOP ACCESS</span>
          <h1>Employees</h1>
          <p>
            Cashiers can sell catalogue items at listed prices and print their own bills. You manage stock,
            refunds, reports and the cash drawer.
          </p>
        </div>
      </div>
      <form onSubmit={(e) => void save(e)} className="panel settings">
        <h2>Invite a cashier</h2>
        {ready && (
          <p>
            <strong>
              {used} / {limit} cashier seats used
            </strong>{' '}
            · Invitations count immediately. Your owner account is excluded.
          </p>
        )}
        {ready && full && (
          <Notice>
            All seats are in use. Disable a cashier below or contact SEO PLUS for a higher limit.
          </Notice>
        )}
        <fieldset disabled={busy || !ready || full}>
          <div className="form-grid">
            <label>
              Name on receipts
              <input required name="name" maxLength={60} placeholder="Cashier name" />
            </label>
            <label>
              Employee email
              <input required type="email" name="email" maxLength={254} placeholder="Use a separate email" />
            </label>
          </div>
          <p className="muted">
            Open the cash drawer before a shift. New cashiers need full payment and cannot offer discounts or
            add custom items.
          </p>
          <button className="primary">Send invitation</button>
        </fieldset>
      </form>
      {notice && <Notice good>{notice}</Notice>}
      {error && <Notice>{error}</Notice>}
      {staff.map((m) => (
        <form
          className="panel settings"
          key={m.id + JSON.stringify(m)}
          onSubmit={(e) => void save(e, m)}
          style={{ marginTop: 16 }}
        >
          <h2>
            {m.name} · {m.active ? 'Active' : 'Disabled'}
          </h2>
          <p>{m.email}</p>
          <fieldset disabled={busy}>
            <div className="form-grid">
              {(
                [
                  ['active', 'Allow checkout access'],
                  ['discounts', 'Allow discounts'],
                  ['credit', 'Allow unpaid or partial bills'],
                  ['custom_items', 'Allow custom items and prices'],
                ] as const
              ).map(([key, label]) => (
                <label className="checkbox" key={key}>
                  <input
                    type="checkbox"
                    name={key}
                    disabled={key === 'active' && !m.active && full}
                    defaultChecked={m[key]}
                  />
                  {label}
                </label>
              ))}
            </div>
            <button>Save permissions</button>
          </fieldset>
        </form>
      ))}
    </main>
  );
}

type Bill = { id: string; total_cents: number; created_at: string; cancelled_at: string | null };
export function CashierDesk() {
  const [staff, setStaff] = useState<Cashier>(),
    [error, fail] = useState(''),
    [bills, setBills] = useState<Bill[]>([]);
  useEffect(() => {
    let live = true;
    async function load() {
      try {
        const c = await rpc<Cashier>('cashier_context');
        if (live) {
          setStaff(c);
          fail('');
        }
      } catch (e) {
        if (live) {
          fail(message(e));
          // Keep unfinished tabs during transient network errors. The database rechecks every sale.
          if (message(e).includes('Checkout unavailable')) {
            setStaff(undefined);
            setBills([]);
          }
        }
      }
    }
    void load();
    const timer = setInterval(load, 30000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  async function history() {
    const r = await db!
      .from('orders')
      .select('id,total_cents,created_at,cancelled_at')
      .order('created_at', { ascending: false })
      .limit(20);
    if (r.error) fail(message(r.error));
    else setBills(r.data);
  }
  return (
    <div style={{ maxWidth: 1350, margin: 'auto' }}>
      <div className="page-heading" style={{ padding: '16px 4%', margin: 0 }}>
        <strong>SellerDesk LK · {staff?.cashier || 'Cashier'}</strong>
        <button className="logout" onClick={() => void db!.auth.signOut()}>
          Sign out
        </button>
      </div>
      {error && <Notice>{error}</Notice>}
      {staff ? (
        <>
          <Checkout staff={staff} />
          <section className="panel settings" style={{ margin: '0 4% 32px' }}>
            <button onClick={() => void history()}>My latest 20 bills</button>
            {bills.map((b) => (
              <div key={b.id}>
                <p>
                  #{b.id.slice(0, 8).toUpperCase()} ·{' '}
                  {new Date(b.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Colombo' })} ·{' '}
                  {b.cancelled_at ? 'Cancelled' : money(b.total_cents)}
                </p>
                <BillPrint id={b.id} />
              </div>
            ))}
          </section>
        </>
      ) : (
        !error && <Loading />
      )}
    </div>
  );
}
