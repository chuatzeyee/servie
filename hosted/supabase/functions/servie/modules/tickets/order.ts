// Labels with their counts, in the order in which the lists show them.
import { byText } from "../../shared/python.ts";

export const ranked = (counts: ReadonlyMap<string, number>): { label: string; count: number }[] =>
  [...counts].sort(([a, n], [b, m]) => m - n || byText(a, b)).map(([label, count]) => ({ label, count }));
