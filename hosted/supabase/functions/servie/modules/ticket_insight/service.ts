// The quality of the service: walk-ups helped, incidents resolved within three days, and satisfaction
// (backend/app/ticket_service.py). A percentage of fewer than five reads as a trend, so there is none.
import { round1 } from "../../shared/python.ts";
import type { Bucket } from "../../shared/ticket_periods.ts";
import type { Figures, Served } from "./figures.ts";
import type { Surveys } from "./surveys.ts";

const MIN_SAMPLE = 5;
const pct = (part: number, whole: number): number | null => whole >= MIN_SAMPLE ? round1(part * 100 / whole) : null;
const csat = (given?: { n: number; score: number }) => given ? pct(given.score / 100, given.n) : null;
const NOTHING: Served = { helped: 0, ended: 0, fast: 0, timed: 0 };
const NO_ANSWERS = { n: 0, score: 0 };

export function serviceOf(f: Pick<Figures, "points" | "prev_served" | "untimed"> | null, surveys: Surveys | null, compared: boolean, cells: readonly Bucket[]) {
  const total = (f?.points ?? []).reduce((sum, p) => ({
    helped: sum.helped + p.helped, ended: sum.ended + p.ended, fast: sum.fast + p.fast, timed: sum.timed + p.timed,
  }), NOTHING);
  const points = new Map(f?.points.map((p) => [p.start, p]));
  const answers = new Map(surveys?.points.map((p) => [p.start, p]));
  const before = f?.prev_served ?? NOTHING;
  const [given, earlier] = [surveys?.now ?? NO_ANSWERS, surveys?.before ?? NO_ANSWERS];
  return {
    walkups_helped: { pct: pct(total.helped, total.ended), prev_pct: compared ? pct(before.helped, before.ended) : null, count: total.ended },
    resolved_3d: { pct: pct(total.fast, total.timed), prev_pct: compared ? pct(before.fast, before.timed) : null, count: total.timed, untimed: f?.untimed ?? 0 },
    csat: {
      pct: csat(given), prev_pct: compared ? csat(earlier) : null, responses: given.n, prev_responses: earlier.n,
      questions: (surveys?.questions ?? []).map((q) => ({ label: q.label, responses: q.n, pct: csat(q) })),
    },
    series: cells.map(({ key, start }) => {
      const point = points.get(start) ?? NOTHING;
      return {
        key, walkups_helped_pct: pct(point.helped, point.ended), resolved_3d_pct: pct(point.fast, point.timed),
        csat_pct: csat(answers.get(start)), csat_responses: answers.get(start)?.n ?? 0,
      };
    }),
  };
}
