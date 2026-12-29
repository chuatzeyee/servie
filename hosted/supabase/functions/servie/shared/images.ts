// What an uploaded image really is, read from its first bytes, and whether it is whole
// (backend/app/images.py). Pixels are not decoded.

const ascii = (data: Uint8Array, from: number, to: number) => String.fromCharCode(...data.subarray(from, to));
const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);

/** The type from the first bytes, whatever the browser or the name says. SVG is never an image here. */
export function sniffImage(data: Uint8Array): string | null {
  if (ascii(data, 0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (ascii(data, 0, 3) === "\xff\xd8\xff") return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(ascii(data, 0, 6))) return "image/gif";
  return ascii(data, 0, 4) === "RIFF" && ascii(data, 8, 12) === "WEBP" ? "image/webp" : null;
}

export function isWholeImage(data: Uint8Array, mime: string): boolean {
  const check = ({ "image/png": wholePng, "image/jpeg": wholeJpeg, "image/webp": wholeWebp } as Record<string, (d: Uint8Array) => boolean>)[mime];
  return check?.(data) ?? false;
}

/** Chunks from IHDR to IEND, with image data between them and nothing after. */
function wholePng(data: Uint8Array): boolean {
  const at32 = (at: number) => view(data).getUint32(at);
  if (data.length < 24 || ascii(data, 12, 16) !== "IHDR" || !at32(16) || !at32(20)) return false;
  let pixels = false;
  for (let at = 8; at + 12 <= data.length;) {
    const kind = ascii(data, at + 4, at + 8), end = at + 12 + at32(at);
    if (kind === "IEND") return pixels && end === data.length;
    pixels ||= kind === "IDAT";
    at = end;
  }
  return false;
}

/** The codes among the frame markers that are tables. */
const TABLES = [0xc4, 0xc8, 0xcc];

/** Segments to the start of the scan, one giving the size, and the end marker last. */
function wholeJpeg(data: Uint8Array): boolean {
  let last = data.length;
  while (last && data[last - 1] === 0) last -= 1;  // some cameras pad the file
  if (data[last - 2] !== 0xff || data[last - 1] !== 0xd9) return false;
  const at16 = (at: number) => at + 2 <= data.length ? view(data).getUint16(at) : 0;
  let sized = false;
  for (let at = 2; at + 4 <= data.length && data[at] === 0xff;) {
    const marker = data[at + 1], length = at16(at + 2);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xda) return sized;
    if (length < 2) return false;
    if (marker >= 0xc0 && marker <= 0xcf && !TABLES.includes(marker)) sized = at16(at + 5) > 0 && at16(at + 7) > 0;
    at += 2 + length;
  }
  return false;
}

/** A RIFF file as long as it says, whose chunks fill it and include an image. */
function wholeWebp(data: Uint8Array): boolean {
  const at32 = (at: number) => view(data).getUint32(at, true);
  if (at32(4) + 8 !== data.length) return false;
  let at = 12, pixels = false;
  while (at + 8 <= data.length) {
    const size = at32(at + 4);
    pixels ||= size > 0 && ["VP8 ", "VP8L", "ANMF"].includes(ascii(data, at, at + 4));
    at += 8 + size + size % 2;
  }
  return pixels && at === data.length;
}
