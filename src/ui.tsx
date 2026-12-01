import { useEffect, useRef, type ReactNode } from 'react';
import { Package, X } from 'lucide-react';
export function Notice({ children, good = false }: { children: ReactNode; good?: boolean }) { return <div className={`notice ${good ? 'success' : ''}`} role={good ? 'status' : 'alert'}>{children}</div>; }

export function Loading() { return <div className="loading" role="status">Loading your workspace…</div>; }

export function Status({ value }: { value: string }) { return <span className={`badge ${value.toLowerCase()}`}>{value}</span>; }

export function Empty({ title, children }: { title: string; children: ReactNode }) { return <div className="empty"><Package size={30} /><h3>{title}</h3><p>{children}</p></div>; }

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLElement>(null);
  const onClose = useRef(close); onClose.current = () => { if (!dialog.current?.querySelector('fieldset:disabled')) close(); };
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const focusable = () => Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]') ?? []).filter(el => !el.matches(':disabled') && el.offsetParent !== null);
    const initial = dialog.current?.querySelector<HTMLElement>('[autofocus]') ?? focusable()[0]; initial?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose.current(); }
      if (event.key === 'Tab') {
        const items = focusable(), first = items[0], last = items.at(-1);
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && (document.activeElement === first || !dialog.current?.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || !dialog.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', handler); const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', handler); document.body.style.overflow = previous; previousFocus?.focus(); };
  }, []);
  return <div className="modal-backdrop"><section ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label={title}><div className="section-heading"><h2>{title}</h2><button className="icon-button" onClick={() => onClose.current()} aria-label="Close dialog"><X /></button></div>{children}</section></div>;
}

export function Pagination({ page, count, setPage }: { page: number; count: number; setPage: (page: number) => void }) { if (count <= 20) return null; return <div className="pagination"><span>{page * 20 + 1}–{Math.min((page + 1) * 20, count)} of {count}</span><button disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><button disabled={(page + 1) * 20 >= count} onClick={() => setPage(page + 1)}>Next</button></div>; }
