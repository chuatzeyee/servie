// The summary picture as a list of shapes, in pixels from the top left (backend/app/mobile_png.py). The
// height is known only once everything has its place, so nothing is painted here (picture.ts does that).
import { commas, type Delta, INK, type Layout } from "./layout.ts";

export type Weight = "regular" | "medium" | "semibold" | "bold";
export type Shape =
  | { kind: "text"; x: number; y: number; text: string; size: number; color: string; weight: Weight; align: "left" | "center" | "right" }
  | { kind: "rect"; x: number; y: number; width: number; height: number; color: string; radius: number }
  | { kind: "arrow"; points: [number, number][]; color: string }
  | { kind: "line"; y: number };
export interface Drawing { width: number; height: number; shapes: Shape[] }

export const WIDTH = 1080, PAD = 54;
const POINT = 200 / 72;  // pixels: text sizes are in points, at 200 to the inch
const MUTED = "#64748b", TRACK = "#f1f5f9", CONTEXT_BAR = "#94a3b8";
const PILL = { color: "#334155", background: "#eef2f7" };
// a rise in tickets is a warning, a fall is good
const RISE = { color: "#b45309", background: "#fdf1e3" }, FALL = { color: "#15803d", background: "#e8f5ec" };

export const pixels = (points: number) => points * POINT;
/** Python counts letters by code point. */
const textWidth = (text: string, size: number) => pixels(size) * 0.62 * [...text].length;

class Page {
  readonly shapes: Shape[] = [];
  y = 0;

  text(x: number, y: number, text: string, size: number, color: string, weight: Weight = "regular", align: "left" | "center" | "right" = "left"): void {
    this.shapes.push({ kind: "text", x, y, text, size, color, weight, align });
  }

  rect(x: number, y: number, width: number, height: number, color: string, radius: number): void {
    this.shapes.push({ kind: "rect", x, y, width, height, color, radius });
  }

  line(y: number): void {
    this.shapes.push({ kind: "line", y });
  }

  /** A rounded label; gives back its width. */
  pill(x: number, y: number, text: string, size: number, color = PILL.color, weight: Weight = "medium"): number {
    const height = pixels(size) + 18, width = textWidth(text, size) + 30;
    this.rect(x, y, width, height, PILL.background, height / 2);
    this.text(x + width / 2, y + height / 2 + pixels(size) * 0.36, text, size, color, weight, "center");
    return width;
  }

  /** Labels side by side, in as many lines as they need; gives back where the last line ends. */
  pills(x: number, y: number, texts: string[], size = 9): number {
    const height = pixels(size) + 18;
    let [left, top] = [x, y];
    for (const text of texts) {
      if (left + textWidth(text, size) + 30 > WIDTH - PAD) [left, top] = [x, top + height + 10];
      left += this.pill(left, top, text, size) + 10;
    }
    return top + height;
  }

  change(x: number, y: number, delta: Delta | null): void {
    const size = 8.5;
    if (!delta) return this.text(x, y + 30, "No comparison data", size, MUTED);
    const { color, background } = delta.up === null ? { color: MUTED, background: TRACK } : delta.up ? RISE : FALL;
    const height = pixels(size) + 18, arrow = delta.up === null ? 0 : 26;
    this.rect(x, y, textWidth(delta.text, size) + 30 + arrow, height, background, height / 2);
    if (delta.up !== null) {
      const top = y + height / 2 - 7, [tip, base] = delta.up ? [top, top + 14] : [top + 14, top];
      this.shapes.push({ kind: "arrow", points: [[x + 16, base], [x + 23, tip], [x + 30, base]], color });
    }
    this.text(x + 15 + arrow, y + height / 2 + pixels(size) * 0.36, delta.text, size, color, "semibold");
  }
}

/** The total in a row of its own, then the two kinds side by side. */
function drawFigures(page: Page, kpis: Layout["kpis"]): void {
  for (const row of [kpis.slice(0, 1), kpis.slice(1)]) {
    row.forEach((kpi, at) => {
      const x = PAD + at * 500;
      page.text(x, page.y + 48, commas(kpi.value), 23, kpi.color, "bold");
      page.text(x, page.y + 86, kpi.label, 10, MUTED);
      page.change(x, page.y + 104, kpi.delta);
    });
    if (row.length) page.y += 170;
  }
  page.line(page.y + 10);
  page.y += 50;
}

function drawSection(page: Page, { title, tag, accent, rows, more }: Layout["sections"][number]): void {
  const full = WIDTH - 2 * PAD, tagSize = 9.5;
  page.text(PAD, page.y + 34, title, 14.5, INK, "semibold");
  page.pill(WIDTH - PAD - textWidth(tag, tagSize) - 30, page.y + 2, tag, tagSize, accent, "semibold");
  page.rect(PAD, page.y + 52, 120, 7, accent, 3.5);
  page.y += 92;
  const most = Math.max(...rows.map((row) => row.count));
  for (const { label, count, pills, context } of rows) {
    page.text(PAD, page.y + 26, label, 11, context ? MUTED : INK, context ? "regular" : "medium");
    page.text(WIDTH - PAD, page.y + 26, commas(count), 11.5, context ? MUTED : INK, "semibold", "right");
    page.rect(PAD, page.y + 42, full, 24, TRACK, 8);
    page.rect(PAD, page.y + 42, Math.max(full * count / most, 20), 24, context ? CONTEXT_BAR : accent, 8);
    page.y += 84;
    if (pills.length) page.y = page.pills(PAD, page.y - 6, pills) + 18;
  }
  if (more) {
    page.text(PAD, page.y + 10, more, 9.5, MUTED);
    page.y += 52;
  }
  page.y += 26;
}

function drawTeams(page: Page, teams: string[], note: string): void {
  if (!teams.length) return;
  page.text(PAD, page.y + 34, "By assignment group", 14.5, INK, "semibold");
  page.rect(PAD, page.y + 52, 120, 7, INK, 3.5);
  page.y = page.pills(PAD, page.y + 84, teams, 10) + 40;
  if (note) {
    page.text(PAD, page.y, note, 9.5, MUTED);
    page.y += 30;
  }
}

export function drawingOf(layout: Layout): Drawing {
  const page = new Page();
  page.text(PAD, 74, layout.title, 21, INK, "bold");
  page.text(PAD, 126, layout.subtitle, 11.5, MUTED);
  page.line(168);
  page.y = 206;
  drawFigures(page, layout.kpis);
  layout.sections.forEach((section) => drawSection(page, section));
  drawTeams(page, layout.teams, layout.teams_note);
  return { width: WIDTH, height: page.y + 20, shapes: page.shapes };
}
