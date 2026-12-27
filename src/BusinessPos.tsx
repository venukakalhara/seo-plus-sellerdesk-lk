import { extras } from './Workspace';
import { useState } from 'react';
import { db, type Shop, type Order } from './lib';
import { Modal, Notice } from './ui';
import './business-pos.css';

type Field = [key: string, label: string, type?: string | string[]];
const modules: Record<string, { name: string; fields: Field[]; board?: string }> = {
  counter: { name: 'Quick sale · barcode, walk-in & pay in full', fields: [] },
  dining: {
    name: 'Table service & takeaway',
    board: 'Kitchen tickets',
    fields: [
      ['service', 'Order type', ['Dine-in', 'Takeaway', 'Delivery']],
      ['tableNumber', 'Table / token'],
      ['covers', 'Guests', 'number'],
      ['kitchen', 'Kitchen instructions'],
    ],
  },
  rooms: {
    name: 'Room stays & overlap checks',
    board: 'Room bookings',
    fields: [
      ['room', 'Room number'],
      ['arrival', 'Check-in', 'date'],
      ['departure', 'Check-out', 'date'],
      ['guests', 'Guests', 'number'],
    ],
  },
  delivery: {
    name: 'Dispatch & delivery',
    board: 'Dispatch',
    fields: [
      ['destination', 'Delivery address'],
      ['courier', 'Courier / vehicle'],
      ['tracking', 'Tracking number'],
      ['collection', 'Collection', ['Prepaid', 'Cash on delivery', 'On account']],
    ],
  },
  site: {
    name: 'Site & contractor orders',
    board: 'Site orders',
    fields: [
      ['site', 'Project / site'],
      ['contractor', 'Contractor'],
      ['po', 'Purchase order number'],
      ['loading', 'Loading instructions'],
    ],
  },
  appointment: {
    name: 'Appointments & staff',
    board: 'Appointments',
    fields: [
      ['appointment', 'Appointment · Sri Lanka', 'datetime-local'],
      ['staff', 'Staff member'],
      ['duration', 'Duration (minutes)', 'number'],
    ],
  },
  repair: {
    name: 'Repairs & job cards',
    board: 'Repair jobs',
    fields: [
      ['device', 'Item / model'],
      ['serial', 'Serial number'],
      ['fault', 'Reported issue'],
      ['technician', 'Technician'],
    ],
  },
  vehicle: {
    name: 'Vehicle service',
    board: 'Workshop jobs',
    fields: [
      ['registration', 'Registration number'],
      ['mileage', 'Odometer (km)', 'number'],
      ['nextService', 'Next service', 'date'],
    ],
  },
  clothing: {
    name: 'Size, colour & fitting',
    fields: [
      ['size', 'Size / measurements'],
      ['colour', 'Colour / fabric'],
      ['fitting', 'Fitting date', 'date'],
    ],
  },
  batch: {
    name: 'Batch & expiry references',
    fields: [
      ['batch', 'Batch reference'],
      ['expiry', 'Expiry date', 'date'],
    ],
  },
  warranty: {
    name: 'Serial & warranty',
    fields: [
      ['warrantyRef', 'Serial / warranty reference'],
      ['warranty', 'Warranty until', 'date'],
    ],
  },
  custom: {
    name: 'Custom work & pickup',
    board: 'Custom jobs',
    fields: [
      ['spec', 'Design / specifications'],
      ['pickup', 'Pickup · Sri Lanka', 'datetime-local'],
    ],
  },
  events: {
    name: 'Event planning',
    board: 'Events',
    fields: [
      ['event', 'Event date & time', 'datetime-local'],
      ['venue', 'Venue'],
      ['attendance', 'Headcount', 'number'],
    ],
  },
  rental: {
    name: 'Rentals & returns',
    board: 'Rentals',
    fields: [
      ['asset', 'Rental item / asset ID'],
      ['start', 'Rental start', 'date'],
      ['returnBy', 'Return date', 'date'],
    ],
  },
  online: {
    name: 'Online order references',
    fields: [
      ['channel', 'Channel', ['WhatsApp', 'Facebook', 'Instagram', 'TikTok', 'Website', 'Marketplace']],
      ['external', 'External order ID'],
    ],
  },
  membership: {
    name: 'Membership periods',
    board: 'Memberships',
    fields: [
      ['member', 'Member ID'],
      ['plan', 'Plan / class'],
      ['validUntil', 'Valid until', 'date'],
    ],
  },
  wholesale: {
    name: 'Bulk & trade sales',
    fields: [
      ['buyer', 'Buyer / dealer'],
      ['tradeRef', 'Trade reference'],
      ['packs', 'Pack size / unit'],
    ],
  },
  travel: {
    name: 'Trips & pickups',
    board: 'Trips',
    fields: [
      ['from', 'Pickup location'],
      ['to', 'Destination'],
      ['trip', 'Departure · Sri Lanka', 'datetime-local'],
      ['passengers', 'Passengers', 'number'],
    ],
  },
  reference: {
    name: 'Job reference & instructions',
    board: 'Jobs',
    fields: [
      ['reference', 'Job reference'],
      ['instructions', 'Instructions'],
    ],
  },
};
const groups: [string, string, string[]][] = [
  [
    'Food & drink',
    'dining counter delivery',
    ['Restaurant', 'Café', 'Fast food', 'Food truck', 'Juice bar', 'Bar'],
  ],
  ['Food & drink', 'counter custom batch delivery', ['Bakery', 'Cake shop', 'Home kitchen']],
  ['Hospitality', 'rooms', ['Hotel', 'Guest house', 'Villa', 'Hostel', 'Resort', 'Homestay']],
  [
    'Retail',
    'counter',
    [
      'Retail shop',
      'Supermarket',
      'Convenience store',
      'Bookshop',
      'Stationery',
      'Gift shop',
      'Toy shop',
      'Pet shop',
      'Fuel station',
    ],
  ],
  [
    'Retail',
    'counter batch',
    [
      'Grocery',
      'Pharmacy',
      'Cosmetics',
      'Fruit & vegetables',
      'Meat & seafood',
      'Dairy',
      'Farm products',
      'Agro shop',
    ],
  ],
  ['Retail', 'counter clothing', ['Clothing', 'Footwear', 'Textiles', 'Fashion accessories']],
  [
    'Trade',
    'counter site delivery wholesale',
    ['Hardware', 'Building materials', 'Paint shop', 'Timber', 'Electrical supplies', 'Plumbing supplies'],
  ],
  ['Trade', 'wholesale delivery batch', ['Wholesale', 'Distribution', 'Import & export']],
  [
    'Trade',
    'site custom delivery',
    ['Construction', 'Furniture', 'Metal works', 'Carpentry', 'Manufacturing'],
  ],
  [
    'Technology',
    'counter warranty repair',
    ['Electronics', 'Mobile phone shop', 'Computer shop', 'Home appliances', 'Watch shop'],
  ],
  [
    'Services',
    'appointment',
    ['Salon', 'Barber shop', 'Beauty spa', 'Consulting', 'Pet grooming', 'Cleaning service', 'Clinic'],
  ],
  ['Services', 'appointment repair vehicle', ['Garage', 'Vehicle service', 'Tyre shop', 'Motorcycle repair']],
  ['Services', 'vehicle counter warranty', ['Auto parts', 'Vehicle accessories']],
  ['Services', 'repair warranty', ['Repair shop', 'Technical services']],
  ['Services', 'clothing custom', ['Tailoring', 'Dressmaking', 'Laundry']],
  ['Services', 'custom delivery', ['Printing', 'Florist', 'Jewellery', 'Handicrafts', 'Signage']],
  ['Services', 'membership', ['Gym', 'Tuition classes', 'Training centre', 'Club', 'Subscription services']],
  [
    'Services',
    'events custom',
    ['Event planning', 'Photography', 'Catering', 'Wedding services', 'Banquet hall'],
  ],
  ['Services', 'rental', ['Equipment rental', 'Costume rental', 'Party supplies rental']],
  ['Services', 'rental vehicle', ['Vehicle rental']],
  ['Services', 'travel', ['Tours & travel', 'Taxi service', 'Passenger transport']],
  ['Services', 'delivery', ['Courier', 'Logistics']],
  ['Online', 'online delivery', ['Online store', 'Social media seller', 'Dropshipping']],
  ['Other', 'reference', ['Freelancer', 'Agency', 'Professional services', 'Other']],
  ['Other', '', ['General']],
];
const presets = new Map(
  groups.flatMap(([, list, types]) => types.map((type) => [type, list ? list.split(' ') : []] as const)),
);
export const featuresFor = (shop: Pick<Shop, 'pos_type' | 'pos_features'> | null) =>
  (shop?.pos_features ?? presets.get(shop?.pos_type || 'General') ?? ['reference']).filter((k) =>
    Object.hasOwn(modules, k),
  );
export function SuggestedTools({ type }: { type: string }) {
  return <ToolList shop={{ pos_type: type }} />;
}
export function ToolList({ shop }: { shop: Pick<Shop, 'pos_type' | 'pos_features'> }) {
  const keys = featuresFor(shop);
  return <span>{keys.map((key) => modules[key].name).join(' · ') || 'Standard POS'}</span>;
}
export function BusinessType({
  value,
  onChange,
  si = false,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  si?: boolean;
  disabled?: boolean;
}) {
  const other = !!value && (!presets.has(value) || value === 'Other');
  return (
    <>
      <label>
        {si ? 'ව්‍යාපාර වර්ගය' : 'Business type'}
        <select
          name="pos_type"
          required
          disabled={disabled}
          value={other ? 'Other' : value}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="" disabled>
            {si ? 'ව්‍යාපාර වර්ගය තෝරන්න' : 'Choose your business type'}
          </option>
          {[...new Set(groups.map((g) => g[0]))].map((group) => (
            <optgroup key={group} label={group}>
              {groups
                .filter((g) => g[0] === group)
                .flatMap((g) => g[2])
                .sort()
                .map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      {other && (
        <label>
          {si ? 'ව්‍යාපාර වර්ගයේ නම' : 'Specify your business type'}
          <input
            name="other_type"
            required
            pattern=".*\S.*"
            maxLength={80}
            disabled={disabled}
            defaultValue={value === 'Other' ? '' : value}
          />
        </label>
      )}
    </>
  );
}
export function ConfigurePos({ shop, close, saved }: { shop: Shop; close: () => void; saved: () => void }) {
  const [type, setType] = useState(shop.pos_type || 'General');
  const [staffEnabled, setStaffEnabled] = useState(!!shop.cashier_limit);
  const [limit, setLimit] = useState(String(shop.cashier_limit || 1));
  const [tools, setTools] = useState(shop.enabled_tools ?? []);
  const [options, setOptions] = useState(featuresFor(shop));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const preset = (v: string) => {
    setType(v);
    setOptions(featuresFor({ pos_type: v }));
  };
  return (
    <Modal title={'Customize POS · ' + shop.name} close={busy ? () => {} : close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const pos_type = String(f.get('other_type') || type).trim();
          setBusy(true);
          const result = await db!
            .from('shops')
            .update({
              pos_type,
              pos_features: options,
              enabled_tools: tools,
              cashier_limit: staffEnabled ? Number(limit) : 0,
            })
            .eq('id', shop.id)
            .select('id')
            .single();
          setBusy(false);
          if (result.error) setError(result.error.message);
          else saved();
        }}
      >
        <fieldset disabled={busy}>
          <h3>
            Owner tools · {tools.length + Number(staffEnabled)} of {extras.length + 1} enabled
          </h3>
          <p className="muted">
            Unchecked tools appear locked. Changing the business type keeps these choices.
          </p>
          <div className="pos-options">
            <label>
              <input
                type="checkbox"
                checked={staffEnabled}
                onChange={(e) => setStaffEnabled(e.target.checked)}
              />
              Employee management
            </label>
            {extras.map(({ key, label }) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={tools.includes(key)}
                  onChange={(e) =>
                    setTools(e.target.checked ? [...tools, key] : tools.filter((t) => t !== key))
                  }
                />
                {label}
              </label>
            ))}
          </div>
          {staffEnabled ? (
            <label>
              Maximum active cashiers
              <input
                type="number"
                min="1"
                step="1"
                max="2147483647"
                required
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
              />
              <small>
                Owner excluded. Invitations use a seat immediately. Disable excess cashiers before lowering
                this limit.
              </small>
            </label>
          ) : (
            <p className="muted">
              Locking Employees stops staff checkout and disables staff accounts. Owners can reactivate them
              after unlocking.
            </p>
          )}
          <BusinessType value={type} onChange={preset} />
          <p className="muted">
            Changing type loads suggested tools. All shops keep sales, payments, invoices and inventory. You
            can enable additional reports. Previous orders stay intact.
          </p>
          <button type="button" onClick={() => setOptions(featuresFor({ pos_type: type }))}>
            Restore suggested tools
          </button>
          <div className="pos-options">
            {Object.entries(modules).map(([key, m]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={options.includes(key)}
                  onChange={(e) =>
                    setOptions(e.target.checked ? [...options, key] : options.filter((k) => k !== key))
                  }
                />
                {m.name}
              </label>
            ))}
          </div>
          {error && <Notice>{error}</Notice>}
          <div className="form-actions">
            <button type="button" onClick={close}>
              Cancel
            </button>
            <button className="primary">{busy ? 'Saving…' : 'Save POS settings'}</button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
export function PosFields({ features }: { features: string[] }) {
  const [stay, setStay] = useState(false);
  const [nights, setNights] = useState(0);
  return (
    <>
      {features.map((k) => {
        const m = modules[k];
        if (!m.fields.length) return null;
        return (
          <details
            className="pos-fields"
            onChange={(e) => {
              if (k !== 'rooms') return;
              const form = e.currentTarget.closest('form');
              if (form) {
                const data = new FormData(form);
                setNights(
                  (Date.parse(String(data.get('pos_departure'))) -
                    Date.parse(String(data.get('pos_arrival')))) /
                    86400000,
                );
              }
            }}
            key={k}
            open={k === 'dining' || k === 'rooms'}
          >
            <summary>{m.name}</summary>
            {k === 'rooms' && (
              <label className="pos-check">
                <input type="checkbox" checked={stay} onChange={(e) => setStay(e.target.checked)} />
                Book a room for this order
              </label>
            )}
            {(k !== 'rooms' || stay) && (
              <div className="form-grid">
                {m.fields.map(([id, label, type]) => (
                  <label key={id}>
                    {label}
                    {Array.isArray(type) ? (
                      <select name={'pos_' + id}>
                        <option value="">Select</option>
                        {type.map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        name={'pos_' + id}
                        type={type || 'text'}
                        min={type === 'number' ? 1 : undefined}
                        required={['room', 'arrival', 'departure'].includes(id)}
                        maxLength={200}
                      />
                    )}
                  </label>
                ))}
              </div>
            )}
            {k === 'rooms' && stay && Number.isFinite(nights) && nights > 0 && (
              <strong>
                {nights} night{nights === 1 ? '' : 's'} · Use this quantity for a nightly rate.
              </strong>
            )}
          </details>
        );
      })}
    </>
  );
}
export function orderDetails(form: FormData) {
  const details: Record<string, string> = {};
  form.forEach((v, k) => {
    if (k.startsWith('pos_') && String(v).trim()) details[k.slice(4)] = String(v).trim();
  });
  if (details.appointment) details.appointment = details.appointment.replace('T', ' ');
  if (details.start && details.returnBy && details.start > details.returnBy)
    throw new Error('Return date must be on or after rental start.');
  if (details.arrival && details.departure && details.arrival >= details.departure)
    throw new Error('Check-out must be after check-in.');
  return details;
}
export function jobFields(details: Record<string, string>) {
  return Object.entries(modules)
    .filter(([k]) => !['dining', 'delivery'].includes(k))
    .flatMap(([, m]) => m.fields)
    .filter(([key]) => details[key])
    .map(([key, label]) => label + ' · ' + details[key]);
}
export function PosSummary({ order, compact = false }: { order: Order; compact?: boolean }) {
  const entries = Object.values(modules)
    .flatMap((m) => m.fields)
    .filter(([id]) => order.pos_details?.[id]);
  if (!entries.length) return null;
  return (
    <div className="pos-summary">
      {entries.slice(0, compact ? 3 : undefined).map(([id, label]) => (
        <small key={id}>
          {label} · {order.pos_details![id].replace(/^(\d{4}-\d\d-\d\d)T/, '$1 ')}
        </small>
      ))}
    </div>
  );
}
export function PosBoard({
  shop,
  filter,
  change,
}: {
  shop: Shop;
  filter: string;
  change: (v: string) => void;
}) {
  const enabled = featuresFor(shop);
  if (!enabled.length && shop.pos_type === 'General') return null;
  return (
    <section className="pos-board">
      <div>
        <strong>{shop.pos_type} POS</strong>
        <small>{enabled.map((k) => modules[k].name).join(' · ') || 'Standard tools'}</small>
      </div>
      <label>
        Order view
        <select value={filter} onChange={(e) => change(e.target.value)}>
          <option value="">All orders</option>
          <option value="active">Open orders</option>
          {enabled.map(
            (k) =>
              modules[k].board && (
                <option value={k} key={k}>
                  {modules[k].board}
                </option>
              ),
          )}
        </select>
      </label>
    </section>
  );
}
export function viewKeys(key: string) {
  return Object.hasOwn(modules, key) ? modules[key].fields.map((f) => f[0]) : [];
}
