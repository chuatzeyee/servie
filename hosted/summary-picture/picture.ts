// The one-page summary for a phone, drawn in the browser:
//
//   const summary = (await (await fetch(".../api/tickets/mobile-summary?...")).json()).data;
//   const png = await summaryPicture(summary);            // a Blob of type image/png
//   link.download = summary.file_name;
//
// The page has to have the font (Poppins in 400, 500, 600 and 700, unless another is named); it is waited
// for here, since a canvas draws with whatever is there at that moment.
import { type Drawing, drawingOf, PAD, pixels, type Shape, type Weight } from "./drawing.ts";
import { layoutOf, type Summary } from "./layout.ts";

export type { Summary } from "./layout.ts";

const PAGE = "#ffffff", GRID = "#e2e8f0";
const WEIGHTS: Record<Weight, number> = { regular: 400, medium: 500, semibold: 600, bold: 700 };
const LINE_WIDTH = pixels(1.2);

function paint(to: CanvasRenderingContext2D, shape: Shape, width: number, font: string): void {
  to.beginPath();
  if (shape.kind === "text") {
    to.font = `${WEIGHTS[shape.weight]} ${pixels(shape.size)}px ${font}`;
    to.fillStyle = shape.color;
    to.textAlign = shape.align;
    to.fillText(shape.text, shape.x, shape.y);
  } else if (shape.kind === "rect") {
    to.fillStyle = shape.color;
    to.roundRect(shape.x, shape.y, shape.width, shape.height, shape.radius);
    to.fill();
  } else if (shape.kind === "arrow") {
    to.fillStyle = shape.color;
    shape.points.forEach(([x, y]) => to.lineTo(x, y));
    to.fill();
  } else {
    to.strokeStyle = GRID;
    to.lineWidth = LINE_WIDTH;
    to.moveTo(PAD, shape.y);
    to.lineTo(width - PAD, shape.y);
    to.stroke();
  }
}

/** Draws on a canvas of its own size, which it sets. */
export function paintOn(canvas: HTMLCanvasElement, { width, height, shapes }: Drawing, font: string): void {
  canvas.width = width;
  canvas.height = Math.floor(height);
  const to = canvas.getContext("2d");
  if (!to) throw new Error("This browser cannot draw the picture");
  to.fillStyle = PAGE;
  to.fillRect(0, 0, canvas.width, canvas.height);
  shapes.forEach((shape) => paint(to, shape, width, font));
}

export async function summaryPicture(summary: Summary, font = "Poppins, sans-serif"): Promise<Blob> {
  await Promise.all(Object.values(WEIGHTS).map((weight) => document.fonts.load(`${weight} 16px ${font}`)));
  const canvas = document.createElement("canvas");
  paintOn(canvas, drawingOf(layoutOf(summary)), font);
  return await new Promise((resolve, reject) =>
    canvas.toBlob((png) => png ? resolve(png) : reject(new Error("The picture could not be made")), "image/png"));
}
