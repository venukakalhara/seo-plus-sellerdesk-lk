import { useEffect, useState } from 'react';
import { Printer, Bluetooth } from 'lucide-react';
import { connect, disconnect, preferences, connected, supports, type Mode, type Paper } from './print-device';
import { sampleTicket, receiptHtml, printTicket, loadTicket, type Slip } from './receipt';
import { Notice, Modal } from './ui';
import { message } from './lib';

export function PrinterPanel() {
  const [language, setLanguage] = useState(localStorage.getItem('bill-language') || 'en');
  const [preview, setPreview] = useState('');
  const [prefs, update] = useState(preferences);
  const { mode, paper } = prefs;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [status, setStatus] = useState('');
  const [service, setService] = useState(localStorage.getItem('printer-service') || '');
  const [target, setTarget] = useState(localStorage.getItem('printer-write') || '');
  const [speed, setSpeed] = useState(Number(localStorage.getItem('printer-speed')) || 9600);
  const [device, setDevice] = useState(connected(mode));
  useEffect(() => {
    const timer = setInterval(() => setDevice(connected(mode)), 1500);
    return () => clearInterval(timer);
  }, [mode]);
  function save(m: Mode, p: Paper) {
    setPreview('');
    setError('');
    setStatus('');
    if (m !== mode) void disconnect().catch((e) => setError(message(e)));
    localStorage.setItem('pos-printer', m);
    localStorage.setItem('pos-paper', p);
    update({ mode: m, paper: p });
    setDevice(connected(m));
  }
  async function run(action: 'preview' | 'test' | 'connect' | 'disconnect') {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      if (action === 'connect') {
        await connect(mode, service.trim(), target.trim(), speed);
        localStorage.setItem('printer-service', service.trim());
        localStorage.setItem('printer-write', target.trim());
        localStorage.setItem('printer-speed', String(speed));
      } else if (action === 'disconnect') await disconnect();
      else {
        const ticket = await sampleTicket();
        if (action === 'preview') {
          setPreview(receiptHtml(ticket, paper));
          return;
        }
        await printTicket(ticket);
        setStatus(mode === 'system' ? 'Print dialog requested.' : 'Test sent. Check the printed paper.');
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setDevice(connected(mode));
      setBusy(false);
    }
  }
  return (
    <fieldset className="printer-panel" disabled={busy}>
      <div className="form-grid">
        <label>
          Connection
          <select
            value={mode}
            onChange={(e) =>
              save(e.target.value as Mode, e.target.value !== 'system' && paper === 'A4' ? '80' : paper)
            }
          >
            <option value="system">System print / PDF</option>
            <option value="ble">Bluetooth LE · ESC/POS</option>
            <option value="serial">Serial / Bluetooth Classic</option>
          </select>
        </label>
        <label>
          Paper width
          <select value={paper} onChange={(e) => save(mode, e.target.value as Paper)}>
            <option value="58">58 mm · 384 dots</option>
            <option value="80">80 mm · 576 dots</option>
            {mode === 'system' && <option>A4</option>}
          </select>
        </label>
        <label>
          Bill language
          <select
            value={language}
            onChange={(e) => {
              localStorage.setItem('bill-language', e.target.value);
              setLanguage(e.target.value);
              setPreview('');
            }}
          >
            <option value="en">English</option>
            <option value="si">සිංහල</option>
            <option value="both">English + සිංහල</option>
          </select>
        </label>
      </div>
      <p>Add both names in Products / Services. If only one is saved, it prints in all languages. </p>
      <p>
        Set your shop logo, contact details and thank-you message in{' '}
        <a href="/business-settings">Business settings</a>.
      </p>
      {mode === 'system' ? (
        <p>
          Pair your printer in device settings or install its driver first. Select it in the print dialog. For
          rolls, select the matching paper size, no margins and disable browser headers and footers.
        </p>
      ) : (
        <>
          <p>
            {mode === 'ble'
              ? 'Choose a Bluetooth Low Energy receipt printer that supports ESC/POS raster images.'
              : 'Use a compatible serial port or a paired Bluetooth Classic SPP printer on a supported desktop browser.'}{' '}
            Only select your own receipt printer. Keep this tab open while printing.
          </p>
          {!supports[mode] && (
            <Notice>
              This browser cannot pair directly. Choose System print / PDF or try a compatible Chrome browser.
            </Notice>
          )}
          {mode === 'ble' ? (
            <details>
              <summary>Advanced · custom BLE profile</summary>
              <p>Leave empty for common profiles. Use UUIDs from the printer manual if required.</p>
              <label>
                Service UUID
                <input disabled={!!device} value={service} onChange={(e) => setService(e.target.value)} />
              </label>
              <label>
                Write characteristic UUID
                <input disabled={!!device} value={target} onChange={(e) => setTarget(e.target.value)} />
              </label>
            </details>
          ) : (
            <label>
              Baud rate
              <select disabled={!!device} value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                {[9600, 19200, 38400, 57600, 115200].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          )}
          <p>{device ? 'Connected · ' + device : 'No printer connected'}</p>
          <button
            type="button"
            disabled={!supports[mode]}
            onClick={() => void run(device ? 'disconnect' : 'connect')}
          >
            <Bluetooth size={16} />
            {device ? 'Disconnect' : 'Connect printer'}
          </button>
        </>
      )}
      <button type="button" disabled={mode !== 'system' && !device} onClick={() => void run('test')}>
        <Printer size={17} />
        {busy ? 'Please wait…' : 'Test print'}
      </button>
      <button type="button" onClick={() => (preview ? setPreview('') : void run('preview'))}>
        {preview ? 'Hide preview' : 'Preview sample bill'}
      </button>
      {preview && (
        <iframe
          sandbox=""
          title="Sample receipt"
          style={{ width: '100%', height: 510, border: '1px solid #ddd' }}
          srcDoc={preview}
        />
      )}
      {error && <Notice>{error}</Notice>}
      {status && <Notice good>{status}</Notice>}
    </fieldset>
  );
}
export function PrinterSettings() {
  return (
    <main className="content">
      <h1>Receipt printer</h1>
      <p className="muted">
        Paper and connection preferences are saved on this device. Direct printers must be connected again
        after a reload.
      </p>
      <section className="panel settings" style={{ maxWidth: 700 }}>
        <PrinterPanel />
      </section>
    </main>
  );
}
export function BillPrint({ id, slips = [] }: { id: string; slips?: Slip[] }) {
  const [busy, setBusy] = useState(false),
    [settings, setSettings] = useState(false),
    [error, setError] = useState(''),
    [status, setStatus] = useState('');
  async function print(slip: Slip) {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await printTicket(await loadTicket(id, slip));
      setStatus(
        preferences().mode === 'system' ? 'Print dialog requested.' : 'Sent to printer. Check the paper.',
      );
    } catch (e) {
      setError(message(e) + ' Check printer settings before retrying.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="print-actions">
      <button type="button" disabled={busy} className="primary" onClick={() => void print('bill')}>
        <Printer size={17} />
        {busy ? 'Preparing…' : 'Print bill'}
      </button>
      {slips.map((s) => (
        <button type="button" key={s} disabled={busy} onClick={() => void print(s)}>
          {s === 'kitchen' ? 'Kitchen ticket' : s === 'job' ? 'Job / booking slip' : 'Dispatch slip'}
        </button>
      ))}
      <button type="button" disabled={busy} onClick={() => setSettings(!settings)}>
        {settings ? 'Hide settings' : 'Printer settings'}
      </button>
      {error && <Notice>{error}</Notice>}
      {status && <Notice good>{status}</Notice>}
      {settings && <PrinterPanel />}
    </div>
  );
}
export function SavedBill({ id, close, slips }: { id: string; close: () => void; slips: Slip[] }) {
  return (
    <Modal title="Order saved" close={close}>
      <p>Order #{id.slice(0, 8).toUpperCase()} is saved. You can reprint from Orders &amp; payments.</p>
      <BillPrint id={id} slips={slips} />
      <div className="form-actions">
        <button onClick={close}>Done</button>
      </div>
    </Modal>
  );
}
