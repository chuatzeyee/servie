// The one order that every part of a report uses: the most first, then by name.
import { byText } from "../../shared/python.ts";
import type { Line } from "./figures.ts";

export interface Facet { label: string; count: number }

export function ranked(lines: readonly Line[], labelOf: (line: Line) => string): Facet[] {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(labelOf(line), (counts.get(labelOf(line)) ?? 0) + line.n);
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || byText(a.label, b.label));
}
