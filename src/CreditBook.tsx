import { useLocation } from 'react-router-dom';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { money, cents, message, rpc, date } from './lib';
import { useInventoryAccess } from './inventory-common';
import { Loading, Notice, Modal, Pagination } from './ui';
import { printDocument } from './receipt';
import './credit-book.css';

type Party = { name: string; phone: string; account: string };
type Bill = Party & {
  id: string;
  ref: string;
  created_at: string;
  billed: number;
  credits: number;
  paid: number;
  balance: number;
};
type Totals = { due: number; refund: number };
type Book = Totals & {
  shop: string;
  generated: string;
  count: number;
  accounts: (Party & Totals & { documents: number; latest: string })[];
  documents: Bill[];
  history: {
    event_id: string;
    event: string;
    created_at: string;
    ref: string;
    method: string;
    delta: number;
    running: number;
  }[];
};
const time = (v: string) =>
  new Date(v).toLocaleString('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' });
function Settlement({
  bill,
  supplier,
  close,
  saved,
}: {
  bill: Bill;
  supplier: boolean;
  close: () => void;
  saved: () => void;
}) {
  const [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [request] = useState(() => crypto.randomUUID());
  const refund = bill.balance < 0,
    max = Math.abs(bill.balance);
  const action = supplier
    ? refund
      ? 'Refund received from supplier'
      : 'Payment to supplier'
    : refund
      ? 'Refund to customer'
      : 'Payment received from customer';
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    try {
      const amount = cents(String(form.get('amount'))),
        note = String(form.get('note')).trim();
      if (!amount || amount > max) throw Error('Enter an amount within the outstanding balance.');
      if (!note) throw Error('Enter a reference or reason.');
      lock(true);
      fail('');
      const args = { p_amount_cents: amount, p_method: form.get('method'), p_request_id: request };
      if (supplier)
        await rpc('pay_supplier', {
          ...args,
          p_purchase_id: bill.id,
          p_direction: refund ? 'refund' : 'payment',
          p_reason: note,
        });
      else if (refund)
        await rpc('adjust_order_finance', {
          ...args,
          p_order_id: bill.id,
          p_action: 'refund',
          p_reason: note,
        });
      else await rpc('record_payment', { ...args, p_order_id: bill.id, p_reference: note });
      saved();
    } catch (err) {
      fail(message(err));
      lock(false);
    }
  }
  return (
    <Modal
      title={action}
      close={() => {
        if (!busy) close();
      }}
    >
      <form className="cb-form" onSubmit={submit}>
        <strong>
          {bill.name} · {bill.ref} · {money(max)}
        </strong>
        <label>
          Amount · LKR
          <input name="amount" inputMode="decimal" required defaultValue={(max / 100).toFixed(2)} />
        </label>
        <label>
          Method
          <select name="method">
            <option value="cash">Cash</option>
            <option value="bank_transfer">Bank transfer</option>
          </select>
        </label>
        <small>Cash entries require an open cash drawer.</small>
        <label>
          Reference or reason
          <input required name="note" maxLength={200} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center' }}>
          <input type="checkbox" style={{ width: 'auto' }} required />I confirm the money has already changed
          hands.
        </label>
        {error && <Notice>{error}</Notice>}
        <button className="primary" disabled={busy}>
          {busy ? 'Saving…' : refund ? 'Record refund' : 'Record payment'}
        </button>
      </form>
    </Modal>
  );
}
export default function CreditBook() {
  const access = useInventoryAccess();
  const params = new URLSearchParams(useLocation().search),
    initial = params.get('filter');
  const [supplier, switchKind] = useState(params.get('kind') === 'supplier'),
    [key, select] = useState<string | null>(null),
    [search, find] = useState(''),
    [filter, filterBy] = useState<string>(initial === 'due' || initial === 'refund' ? initial : 'open'),
    [page, setPage] = useState(0),
    [rev, reload] = useState(0);
  const [book, show] = useState<Book | null>(null),
    [error, fail] = useState(''),
    [success, notify] = useState(''),
    [bill, edit] = useState<Bill | null>(null);
  const statement = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    show(null);
    fail('');
    const timer = setTimeout(
      () => {
        rpc<Book>('credit_book', {
          p_kind: supplier ? 'supplier' : 'customer',
          p_key: key,
          p_search: search,
          p_filter: filter,
          p_page: page,
        })
          .then((r) => {
            if (!alive) return;
            if (!key && page && page * 20 >= r.count) {
              setPage(0);
              return;
            }
            show(r);
          })
          .catch((err) => {
            if (alive) fail(message(err));
          });
      },
      search && !key ? 250 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [supplier, key, search, filter, page, rev]);
  const due = supplier ? 'Pay suppliers' : 'Collect from customers',
    refund = supplier ? 'Refunds to receive' : 'Refunds to issue';
  const first = book?.documents[0];
  function open(k: string | null) {
    select(k);
    notify('');
    show(null);
  }
  function print() {
    if (!statement.current) return;
    void printDocument(
      '<!doctype html><meta charset="utf-8"><title>Account statement</title><style>@page{size:A4;margin:14mm}body{font:10pt/1.45 Arial,sans-serif;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse}td,th{padding:5px;border-bottom:1px solid #aaa;text-align:right}td:first-child,th:first-child{text-align:left}tr{break-inside:avoid}h3{break-after:avoid}button,.cb-actions{display:none}.cb-totals{display:flex;justify-content:space-between;margin:14px 0}strong,small{display:block}</style>' +
        statement.current.outerHTML,
      'Account statement',
    ).catch((e) => fail(message(e)));
  }
  return (
    <main className="content cb">
      <div className="page-heading">
        <div>
          <h1>Credit book</h1>
          <p>Customer and supplier accounts · LKR</p>
        </div>
        <div className="cb-tools">
          {key && <button onClick={() => open(null)}>Back to accounts</button>}
          <button onClick={() => reload(rev + 1)}>Refresh</button>
          {first && (
            <button className="primary" onClick={print}>
              Print / PDF
            </button>
          )}
        </div>
      </div>
      {!key && (
        <div className="cb-tools">
          {['Customers', 'Suppliers'].map((name, i) => (
            <button
              key={name}
              aria-pressed={supplier === !!i}
              onClick={() => {
                switchKind(!!i);
                find('');
                filterBy('open');
                setPage(0);
              }}
            >
              {name}
            </button>
          ))}
          <input
            type="search"
            aria-label="Search accounts"
            placeholder="Name, phone or reference"
            value={search}
            onChange={(e) => {
              find(e.target.value);
              setPage(0);
            }}
          />
          <select
            aria-label="Balance filter"
            value={filter}
            onChange={(e) => {
              filterBy(e.target.value);
              setPage(0);
            }}
          >
            {Object.entries({
              open: 'Open balances',
              due: 'Payment due',
              refund: 'Refund due',
              settled: 'Settled',
              all: 'All accounts',
            }).map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </div>
      )}
      {success && <Notice good>{success}</Notice>}
      {(error || access.error) && <Notice>{error || access.error}</Notice>}
      {!book && !error && <Loading />}
      {book && (
        <div ref={statement}>
          {first && (
            <div>
              <small>
                {book.shop} · {supplier ? 'Supplier' : 'Customer'} statement · {time(book.generated)} Sri
                Lanka
              </small>
              <h2>{first.name}</h2>
              {first.phone}
            </div>
          )}
          {!key && (
            <small>
              All{' '}
              {supplier ? 'suppliers · received goods only' : 'customers · unlinked bills are kept separate'}{' '}
              · totals before filtering
            </small>
          )}
          <div className="cb-totals">
            <div>
              {due}
              <strong>{money(book.due)}</strong>
            </div>
            <div>
              {refund}
              <strong>{money(book.refund)}</strong>
            </div>
          </div>
          {!key ? (
            <section className="panel padded">
              <h2>
                {book.count} {book.count === 1 ? 'account' : 'accounts'}
              </h2>
              {book.accounts.map((a) => (
                <button className="cb-account" key={a.account} onClick={() => open(a.account)}>
                  <span>
                    <strong>{a.name}</strong>
                    <small>
                      {a.phone}{' '}
                      {a.account.startsWith('bill-') ? ' · #' + a.account.slice(5, 13).toUpperCase() : ''}
                    </small>
                  </span>
                  <span>
                    {a.documents} {a.documents === 1 ? 'bill' : 'bills'}
                    <small>{date(a.latest)}</small>
                  </span>
                  <span>
                    {money(a.due)}
                    {a.refund > 0 && <small>Refund {money(a.refund)}</small>}
                  </span>
                  <span>View →</span>
                </button>
              ))}
              {!book.count && <p>No matching accounts. Try All accounts or change your search.</p>}
              <Pagination count={book.count} page={page} setPage={setPage} />
            </section>
          ) : (
            <>
              <section className="panel padded">
                <h3>
                  {supplier ? 'Purchases' : 'Sales'} · {book.documents.length}
                </h3>
                <div className="cb-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Reference</th>
                        <th>{supplier ? 'Received' : 'Billed'}</th>
                        <th>Credits</th>
                        <th>Net paid</th>
                        <th>Balance</th>
                        {access.writable && <th className="cb-actions">Record</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {book.documents.map((d) => (
                        <tr key={d.id}>
                          <td>
                            {d.ref}
                            <small>{date(d.created_at)}</small>
                          </td>
                          <td>{money(d.billed)}</td>
                          <td>{money(d.credits)}</td>
                          <td>{money(d.paid)}</td>
                          <td>
                            {d.balance < 0 ? 'Refund ' : ''}
                            {money(Math.abs(d.balance))}
                          </td>
                          {access.writable && (
                            <td className="cb-actions">
                              {d.balance !== 0 ? (
                                <button onClick={() => edit(d)}>
                                  {d.balance < 0 ? 'Refund' : 'Payment'}
                                </button>
                              ) : (
                                'Settled'
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <section className="panel padded">
                <h3>Transaction history</h3>
                <p>
                  Positive net balances are payable by {supplier ? 'the shop' : 'the customer'}. Negative
                  balances indicate a refund. Each bill is settled separately.
                </p>
                <div className="cb-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Sri Lanka time</th>
                        <th>Reference</th>
                        <th>Entry</th>
                        <th>Change</th>
                        <th>Running net</th>
                      </tr>
                    </thead>
                    <tbody>
                      {book.history.map((h) => (
                        <tr key={h.event + h.event_id}>
                          <td>{time(h.created_at)}</td>
                          <td>{h.ref}</td>
                          <td>
                            {h.event}
                            <small>{h.method?.replace('_', ' ')}</small>
                          </td>
                          <td>{money(h.delta)}</td>
                          <td>{money(h.running)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      )}
      {bill && (
        <Settlement
          bill={bill}
          supplier={supplier}
          close={() => edit(null)}
          saved={() => {
            edit(null);
            show(null);
            notify('Entry recorded.');
            reload(rev + 1);
          }}
        />
      )}
    </main>
  );
}
