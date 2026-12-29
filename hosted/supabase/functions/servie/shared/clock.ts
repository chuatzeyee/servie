// The organisation's own clock and year (backend/app/clock.py).
import type { Db } from "./db.ts";
import { settings } from "./settings.ts";

const formats = new Map<string, Intl.DateTimeFormat>();

/** The clock on the wall of a zone at a moment, as if it were UTC. */
export function wall(instant: number, zone: string): number {
  if (!formats.has(zone)) {
    formats.set(zone, new Intl.DateTimeFormat("en-GB", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    }));
  }
  const p = Object.fromEntries(formats.get(zone)!.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

export interface Clock {
  zone: string;
  /** For text: "New York time", or "UTC" as it is. */
  zoneName: string;
  /** The clock on the wall: 2026-12-28T17:30:00. */
  now: string;
  today: string;
  /** Midnight at the start of a day, as a moment to compare stored ones with. */
  dayStart(day: string): string;
  fyStartMonth: number;
}

export async function clock(db: Db): Promise<Clock> {
  const { timezone: zone, fy_start_month } = await settings(db);
  const now = new Date(wall(Math.floor(db.now.getTime() / 1000) * 1000, zone)).toISOString().slice(0, 19);
  return {
    zone,
    zoneName: !zone.includes("/") || zone.startsWith("Etc/") ? zone : `${zone.split("/").at(-1)!.replaceAll("_", " ")} time`,
    now,
    today: now.slice(0, 10),
    dayStart(day) {
      const midnight = Date.parse(`${day}T00:00:00Z`);
      const guess = midnight - (wall(midnight, zone) - midnight);
      return new Date(midnight - (wall(guess, zone) - guess)).toISOString();
    },
    fyStartMonth: fy_start_month,
  };
}
