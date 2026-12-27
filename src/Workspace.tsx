import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { LockKeyhole } from 'lucide-react';
import { access, db, message, type Shop } from './lib';
import { Notice, Loading } from './ui';
export const employees = { key: 'employees', path: '/team', label: 'Employee management' };
export const extras = [
  { key: 'daily', path: '', label: 'Daily summary & smart alerts' },
  { key: 'profit', path: '/reports', label: 'Profit reports' },
  { key: 'credit', path: '/credit-book', label: 'Credit book' },
  { key: 'reorder', path: '/inventory/reorder', label: 'Reorder suggestions' },
  { key: 'backup', path: '/backup', label: 'Backup & Excel' },
];
const Workspace = createContext({ shop: null as Shop | null, needs: false, error: '', refresh: () => {} });
export const useWorkspace = () => useContext(Workspace);
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  const [info, setInfo] = useState({ shop: null as Shop | null, needs: false, error: '' });
  useEffect(() => {
    let alive = true;
    async function read() {
      try {
        const [s, p] = await Promise.all([
          db!.from('shops').select('*').single(),
          db!.from('business_profiles').select('shop_id').maybeSingle(),
        ]);
        if (s.error || p.error) throw s.error || p.error;
        if (alive)
          setInfo((prev) => ({
            shop: JSON.stringify(prev.shop) === JSON.stringify(s.data) ? prev.shop : s.data,
            needs: !p.data,
            error: '',
          }));
      } catch (e) {
        if (alive) setInfo((prev) => ({ ...prev, error: message(e) }));
      }
    }
    void read();
    const update = () => {
      if (!document.hidden) refresh();
    };
    const timer = setInterval(update, 60000);
    document.addEventListener('visibilitychange', update);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [revision, refresh]);
  return <Workspace.Provider value={{ ...info, refresh }}>{children}</Workspace.Provider>;
}
export function useEnabled(key: string) {
  const { shop, error } = useWorkspace();
  return (
    !!shop &&
    !error &&
    !shop.suspended &&
    (key === 'employees' ? (shop.cashier_limit ?? 0) > 0 : !!shop.enabled_tools?.includes(key))
  );
}
export function LockBadge({ tool }: { tool: string }) {
  const enabled = useEnabled(tool);
  const { shop } = useWorkspace();
  return !shop || enabled ? null : (
    <LockKeyhole size={15} aria-label="Locked" style={{ marginLeft: 'auto', flexShrink: 0 }} />
  );
}
export function Locked({ label }: { label: string }) {
  return (
    <section className="panel padded">
      <h2>
        <LockKeyhole size={18} /> {label} · Locked
      </h2>
      <p>Contact SEO PLUS to enable this tool for your shop.</p>
      <Link to="/subscription">View subscription</Link>
    </section>
  );
}
export function BusinessSetupGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const { shop, needs, error, refresh } = useWorkspace();
  const decoded = pathname.replace(/%[a-f0-9]{2}/gi, (m) => String.fromCharCode(parseInt(m.slice(1), 16)));
  const tool = [employees, ...extras].find(
    (t) => t.path && t.path === decoded.toLowerCase().replace(/\/+$/, ''),
  );
  const enabled = useEnabled(tool?.key ?? '');
  if (['/business-settings', '/subscription'].includes(pathname)) return children;
  if (error)
    return (
      <main className="content">
        <Notice>{error}</Notice>
        <button onClick={refresh}>Retry</button>
      </main>
    );
  if (!shop) return <Loading />;
  if (needs && access(shop) === 'Active') return <Navigate to="/business-settings?setup=1" replace />;
  if (tool && !enabled)
    return (
      <main className="content">
        <Locked label={tool.label} />
      </main>
    );
  return (
    <>
      {needs && (
        <Notice>
          Activate your subscription, then <Link to="/business-settings">complete your business profile</Link>
          .
        </Notice>
      )}
      {children}
    </>
  );
}
