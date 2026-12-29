// Leave page types and pure helpers (calendar grid, ISO dates).

export type LeaveType = 'annual' | 'medical' | 'planned';
export type DayPart = 'full' | 'am' | 'pm';

export interface LeaveEntry {
  id: number;
  user: { id: number; full_name: string; email: string };
  leave_type: LeaveType;
  start_date: string;
  end_date: string;
  day_part: DayPart;
  note: string;
  days: number;
  created_at: string;
}

export interface LeaveBoard {
  month: string;
  today: string;
  out_today: LeaveEntry[];
  out_this_week: LeaveEntry[];
  entries: LeaveEntry[];
}

export interface CalendarDay {
  iso: string;
  num: number;
  inMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
  entries: LeaveEntry[];
}

export const TYPE_LABEL: Record<LeaveType, string> = {
  annual: 'Annual',
  medical: 'Medical',
  planned: 'Planned',
};


export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isoMonth(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Monday-first month grid (5 or 6 weeks) with each day's leave entries. */
export function buildCalendar(b: LeaveBoard | null, month: string): CalendarDay[] {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const lead = (first.getDay() + 6) % 7; // Monday-start
  const start = new Date(y, m - 1, 1 - lead);
  const days: CalendarDay[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const iso = isoDate(d);
    days.push({
      iso,
      num: d.getDate(),
      inMonth: d.getMonth() === m - 1,
      isToday: iso === b?.today,
      isWeekend: d.getDay() === 0 || d.getDay() === 6,
      entries: (b?.entries ?? []).filter((e) => e.start_date <= iso && iso <= e.end_date),
    });
  }
  // drop trailing all-out-of-month weeks
  while (days.length > 35 && days.slice(-7).every((d) => !d.inMonth)) {
    days.splice(-7);
  }
  return days;
}
