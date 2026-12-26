// Connections live only in the current browser tab. Never reconnect or print on page load.
export type Paper = '58' | '80' | 'A4';
export type Mode = 'system' | 'ble' | 'serial';
type UUID = string | number;
interface Characteristic {
  uuid: string;
  properties: { write: boolean; writeWithoutResponse: boolean };
  writeValueWithResponse(data: Uint8Array): Promise<void>;
  writeValueWithoutResponse(data: Uint8Array): Promise<void>;
}
interface Service {
  getCharacteristics(): Promise<Characteristic[]>;
}
interface Gatt {
  connected: boolean;
  connect(): Promise<Gatt>;
  disconnect(): void;
  getPrimaryService(id: UUID): Promise<Service>;
}
interface Port {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  writable: WritableStream<Uint8Array> | null;
}
interface Devices {
  bluetooth?: {
    requestDevice(options: {
      acceptAllDevices: boolean;
      optionalServices: UUID[];
    }): Promise<{ name?: string; gatt?: Gatt }>;
  };
  serial?: { requestPort(): Promise<Port> };
}
const devices = navigator as Navigator & Devices;
export const supports = { ble: !!devices.bluetooth, serial: !!devices.serial };
interface Link {
  mode: Mode;
  name: string;
  active: () => boolean;
  send: (bytes: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
}
let link: Link | undefined;
let printing = false;
export const connected = (mode: Mode) => (link?.mode === mode && link.active() ? link.name : '');
export async function disconnect() {
  if (printing) throw new Error('Wait for the print job to finish.');
  const prior = link;
  link = undefined;
  await prior?.close();
}
const uuid = (s: string): UUID => (/^[a-f0-9]{4}$/i.test(s) ? Number('0x' + s) : s.toLowerCase());
const normalize = (v: UUID) =>
  typeof v === 'number' ? v.toString(16).padStart(8, '0') + '-0000-1000-8000-00805f9b34fb' : v;
export async function connect(mode: Mode, service: string, characteristic: string, speed: number) {
  if (link?.active()) throw new Error('Disconnect the current printer before pairing another.');
  if (mode === 'serial' && devices.serial) {
    const port = await devices.serial.requestPort();
    await port.open({ baudRate: speed });
    link = {
      mode,
      name: 'Serial printer',
      active: () => !!port.writable,
      close: () => port.close(),
      send: async (bytes) => {
        if (!port.writable) throw new Error('Reconnect the printer.');
        const writer = port.writable.getWriter();
        try {
          await writer.write(bytes);
        } finally {
          writer.releaseLock();
        }
      },
    };
  } else if (mode === 'ble' && devices.bluetooth) {
    // Allow only the selected printer service, or common ESC/POS BLE profiles.
    const profiles: [UUID, UUID][] = [
      [0x18f0, 0x2af1],
      [0xff00, 0xff02],
      [0xffe0, 0xffe1],
      [0xae30, 0xae01],
      [0xffe5, 0xffe9],
      ['6e400001-b5a3-f393-e0a9-e50e24dcca9e', '6e400002-b5a3-f393-e0a9-e50e24dcca9e'],
    ];
    if (Boolean(service) !== Boolean(characteristic))
      throw new Error('Enter both UUIDs or leave both empty.');
    const allowed: [UUID, UUID][] = service ? [[uuid(service), uuid(characteristic)]] : profiles;
    const device = await devices.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: allowed.map((p) => p[0]),
    });
    if (!device.gatt) throw new Error('This device does not offer BLE printing.');
    const server = await device.gatt.connect();
    try {
      for (const [id, writeId] of allowed) {
        const target = await server.getPrimaryService(id).catch(() => null);
        if (!target) continue;
        const ch = (await target.getCharacteristics()).find(
          (c) =>
            c.uuid.toLowerCase() === normalize(writeId) &&
            (c.properties.write || c.properties.writeWithoutResponse),
        );
        if (!ch) continue;
        link = {
          mode,
          name: device.name || 'Bluetooth printer',
          active: () => server.connected,
          close: async () => server.disconnect(),
          send: async (bytes) => {
            for (let i = 0; i < bytes.length; i += 20) {
              const chunk = bytes.slice(i, i + 20);
              if (ch.properties.write) await ch.writeValueWithResponse(chunk);
              else {
                await ch.writeValueWithoutResponse(chunk);
                await new Promise((resolve) => setTimeout(resolve, 8));
              }
            }
          },
        };
        return;
      }
      throw new Error('No supported print service. Check the printer UUIDs or use system printing.');
    } catch (e) {
      server.disconnect();
      throw e;
    }
  } else throw new Error('Direct printing is unavailable here. Use the system print dialog.');
}
export async function transmit(mode: Mode, packets: Uint8Array[]) {
  if (!link || !connected(mode)) throw new Error('Connect the printer first, or select System print.');
  if (printing) throw new Error('Another job is printing.');
  printing = true;
  try {
    for (const packet of packets) await link.send(packet);
  } finally {
    printing = false;
  }
}
export function preferences() {
  const paper = localStorage.getItem('pos-paper'),
    mode = localStorage.getItem('pos-printer');
  return {
    paper: (paper === '80' || paper === 'A4' ? paper : '58') as Paper,
    mode: (mode === 'ble' || mode === 'serial' ? mode : 'system') as Mode,
  };
}
