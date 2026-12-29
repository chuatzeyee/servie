import { Asset, StocktakeSession, Variance, Warehouse } from '../../core/models';

/** Where a warehouse stands in the quarter that is shown. */
export type RoomState = 'open' | 'todo' | 'done';

export interface RoomRow {
  warehouse: Warehouse;
  /** Building, room and note, as far as they are filled in. */
  place: string;
  state: RoomState;
  /** The session that the state comes from: the open one, or the quarter's last closed one. */
  session: StocktakeSession | null;
  /** The last closed session before, for a warehouse that is not begun. */
  before: StocktakeSession | null;
}

const ORDER: Record<RoomState, number> = { open: 0, todo: 1, done: 2 };

export function quarterOf(day: Date): string {
  return `${day.getFullYear()}-Q${Math.floor(day.getMonth() / 3) + 1}`;
}

export function stepQuarter(quarter: string, by: number): string {
  const [year, q] = quarter.split('-Q').map(Number);
  const n = year * 4 + (q - 1) + by;
  return `${Math.floor(n / 4)}-Q${(n % 4) + 1}`;
}

/** '2026-Q4' as it is read in a sentence: 'Q4 2026'. */
export function quarterLabel(quarter: string): string {
  const [year, q] = quarter.split('-');
  return q ? `${q} ${year}` : quarter;
}

/** The next quarter, this one and the four before, with every other one that has a session; newest first. */
export function quarterChoices(current: string, sessions: readonly StocktakeSession[]): string[] {
  const near = [1, 0, -1, -2, -3, -4].map((by) => stepQuarter(current, by));
  return [...new Set([...near, ...sessions.map((s) => s.quarter)])].sort().reverse();
}

export function placeOf(w: Warehouse): string {
  return [w.building, w.room, w.note].filter(Boolean).join(', ');
}

/** The rooms to count: those of the inventory, or those with a session for people who cannot see the inventory. */
export function knownRooms(rooms: readonly Warehouse[] | null, sessions: readonly StocktakeSession[]): Warehouse[] {
  return rooms ? [...rooms] : [...new Map(sessions.map((s) => [s.warehouse.id, s.warehouse])).values()];
}

/** One row for each warehouse: under way first, then what is left to do, then what is counted. `sessions` are newest first. */
export function roomRows(rooms: readonly Warehouse[], sessions: readonly StocktakeSession[], quarter: string): RoomRow[] {
  return rooms
    .map((warehouse): RoomRow => {
      const own = sessions.filter((s) => s.warehouse.id === warehouse.id);
      const open = own.find((s) => !s.closed_at); // only one can be open, whatever its quarter
      const done = own.find((s) => s.closed_at && s.quarter === quarter);
      const state: RoomState = open ? 'open' : done ? 'done' : 'todo';
      return {
        warehouse, place: placeOf(warehouse), state, session: open ?? done ?? null,
        before: state === 'todo' ? (own.find((s) => s.closed_at) ?? null) : null,
      };
    })
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.warehouse.name.localeCompare(b.warehouse.name));
}

export function percent(part: number, whole: number): number {
  return whole ? Math.round((100 * part) / whole) : 0;
}

export function assetName(a: Asset): string {
  return a.model || a.asset_type;
}

/** Those whose number, model, serial number or holder contains the text. */
export function findAssets(assets: readonly Asset[], text: string): Asset[] {
  const t = text.trim().toLowerCase();
  if (!t) return [...assets];
  return assets.filter((a) => [a.inventory_number, a.model, a.serial_number, a.assigned_to].some((v) => v?.toLowerCase().includes(t)));
}

/** The server matches inventory numbers only: a label's barcode or tag is turned into the number of its asset. */
export function numberForCode(code: string, v: Variance | null): string {
  const hit = [...(v?.missing ?? []), ...(v?.sighted ?? [])].find((a) => a.barcode === code || a.rfid_tag === code);
  return hit?.inventory_number ?? code;
}

const cell = (value: string): string => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value; // a spreadsheet must not run it
  return `"${safe.replace(/"/g, '""')}"`;
};

/** The whole result as a spreadsheet: what is missing first. */
export function resultCsv(v: Variance): string {
  const line = (a: Asset, result: string): string =>
    [a.inventory_number, a.serial_number, a.asset_type, a.model, a.assigned_to, result].map((c) => cell(c ?? '')).join(',');
  return [
    ['Inventory number', 'Serial number', 'Type', 'Model', 'Assigned to', 'Result'].map(cell).join(','),
    ...v.missing.map((a) => line(a, 'Missing')),
    ...v.sighted.map((a) => line(a, 'Sighted')),
  ].join('\r\n');
}
