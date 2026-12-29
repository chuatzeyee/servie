// Numbers and texts as Python writes, rounds and sorts them, where JavaScript does it differently.

/** Half up at one decimal of the number as it is written (ticket_periods.round1): 12.25 is 12.3. */
export function round1(value: number): number {
  const [whole, fraction = ""] = String(Math.abs(value)).split(".");
  if (fraction.length < 2 || whole.includes("e") || fraction.includes("e")) {
    return Math.abs(value) < 0.01 ? 0 : value;  // 1e-7 is the only kind with an exponent that comes here
  }
  const tenths = Number(whole + fraction[0]) + (fraction[1] >= "5" ? 1 : 0);
  return Math.sign(value) * tenths / 10;
}

/** round(value): a half goes to the even number. */
export function roundEven(value: number): number {
  const down = Math.floor(value);
  if (value - down !== 0.5) return Math.round(value);
  return down % 2 ? down + 1 : down;
}

/** f"{value:.1f}" and f"{value:.0f}". toFixed takes the exact value too, but a tie away from zero. */
export function fixed(value: number, digits: 0 | 1): string {
  const scaled = value * (digits ? 10 : 1);
  // a tie is exact only where the value is a whole number of 1/64: then so is the product
  return Number.isInteger(value * 64) ? (roundEven(scaled) / (digits ? 10 : 1)).toFixed(digits) : value.toFixed(digits);
}

/** f"{value:,}" of a whole number. */
export const commas = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** str(value) of a float: 5 is "5.0". */
export const float = (value: number): string => Number.isInteger(value) ? `${value}.0` : String(value);

/** A percentage for text: "11.7%", "25%", "1,234.5%" (ticket_periods.pct_text). */
export function pctText(value: number): string {
  const [whole, tenth] = String(round1(value)).split(".");
  return `${commas(Number(whole))}${tenth ? `.${tenth}` : ""}%`;
}

/** Python's order of texts, by code point; JavaScript's own puts an emoji before U+FF21. */
export function byText(a: string, b: string): number {
  const [left, right] = [[...a], [...b]];
  const at = left.findIndex((letter, i) => letter !== right[i]);
  if (at === -1) return left.length - right.length;
  return at >= right.length ? 1 : left[at].codePointAt(0)! - right[at].codePointAt(0)!;
}
