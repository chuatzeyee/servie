// The parts of a zip file, each unpacked piece by piece: a small file that unpacks to gigabytes is
// stopped at the limit, whatever sizes it states.
import { Inflate } from "fflate";
import { Broken, type Limits, Refused } from "./limits.ts";

const DIRECTORY_END = 0x06054b50, DIRECTORY = 0x02014b50, LOCAL = 0x04034b50;
const END_SIZE = 22, LONGEST_COMMENT = 65_535;
const PIECE = 16 * 1024;  // of packed bytes at a time: at most about 16 MB unpacked

interface Entry {
  method: number;
  encrypted: boolean;
  crc: number;
  packed: number;
  size: number;
  at: number;
}

export interface Zip {
  has(name: string): boolean;
  /** The bytes of a part, in pieces. */
  pieces(name: string): Generator<Uint8Array>;
  /** A small part as text, whole. */
  text(name: string): string;
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crcOf(bytes: Uint8Array, before: number): number {
  let c = ~before;
  for (let i = 0; i < bytes.length; i += 1) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

function readDirectory(file: Uint8Array, view: DataView): Map<string, Entry> {
  const first = Math.max(0, file.length - END_SIZE - LONGEST_COMMENT);
  let end = file.length - END_SIZE;
  while (end >= first && view.getUint32(end, true) !== DIRECTORY_END) end -= 1;
  if (end < first) throw new Broken("no directory");
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true), said = view.getUint32(end + 16, true);
  let at = end - size;
  const moved = at - said;  // bytes put before the zip, which Python allows for too
  if (at < 0 || moved < 0) throw new Broken("directory");
  const entries = new Map<string, Entry>();
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > end || view.getUint32(at, true) !== DIRECTORY) throw new Broken("directory");
    const flags = view.getUint16(at + 8, true), named = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(file.subarray(at + 46, at + 46 + named));
    entries.set(name, {
      method: view.getUint16(at + 10, true), encrypted: (flags & 1) === 1, crc: view.getUint32(at + 16, true),
      packed: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), at: view.getUint32(at + 42, true) + moved,
    });
    at += 46 + named + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

export function openZip(file: Uint8Array, limits: Limits): Zip {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file.length < END_SIZE) throw new Broken("no zip");
  const entries = readDirectory(file, view);
  const tooLarge = () => new Refused("This workbook is too large when unpacked. Export a shorter period.");
  if ([...entries.values()].reduce((sum, entry) => sum + entry.size, 0) > limits.unpacked) throw tooLarge();
  let unpacked = 0;

  function* pieces(name: string): Generator<Uint8Array> {
    const entry = entries.get(name);
    if (!entry || entry.encrypted || entry.at + 30 > file.length || view.getUint32(entry.at, true) !== LOCAL) throw new Broken(name);
    const from = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true);
    const packed = file.subarray(from, from + entry.packed);
    if (packed.length !== entry.packed) throw new Broken(name);
    let size = 0, crc = 0;
    const checked = (piece: Uint8Array) => {
      size += piece.length;
      unpacked += piece.length;
      if (unpacked > limits.unpacked) throw tooLarge();
      if (size > entry.size) throw new Broken(name);
      crc = crcOf(piece, crc);
      return piece;
    };
    if (entry.method === 0) {
      for (let at = 0; at < packed.length; at += PIECE * 4) yield checked(packed.subarray(at, at + PIECE * 4));
    } else if (entry.method === 8) {
      const ready: Uint8Array[] = [];
      const inflate = new Inflate((piece) => ready.push(piece));
      for (let at = 0; at < packed.length; at += PIECE) {
        try {
          inflate.push(packed.subarray(at, at + PIECE), at + PIECE >= packed.length);
        } catch {
          throw new Broken(name);
        }
        for (const piece of ready.splice(0)) if (piece.length) yield checked(piece);
      }
    } else {
      throw new Broken(name);
    }
    if (size !== entry.size || crc !== entry.crc) throw new Broken(name);
  }

  function text(name: string): string {
    return [...texts(pieces(name))].join("");
  }
  return { has: (name) => entries.has(name), pieces, text };
}

/** The pieces as text. XML is UTF-8 unless its first bytes or its first line say otherwise. */
export function* texts(pieces: Iterable<Uint8Array>): Generator<string> {
  let decoder: TextDecoder | undefined;
  for (const piece of pieces) {
    decoder ??= new TextDecoder(encodingOf(piece), { fatal: true });
    yield decoded(() => decoder!.decode(piece, { stream: true }));
  }
  if (decoder) yield decoded(() => decoder!.decode());
}

function decoded(decode: () => string): string {
  try {
    return decode();
  } catch {
    throw new Broken("letters");
  }
}

function encodingOf(start: Uint8Array): string {
  if (start[0] === 0xff && start[1] === 0xfe) return "utf-16le";
  if (start[0] === 0xfe && start[1] === 0xff) return "utf-16be";
  const line = String.fromCharCode(...start.subarray(0, 200));
  const named = /^(?:\xef\xbb\xbf)?<\?xml[^>]*\sencoding\s*=\s*["']([\w.-]+)["']/.exec(line)?.[1].toLowerCase();
  if (named === undefined || named === "utf-8" || named === "us-ascii") return "utf-8";
  if (named === "iso-8859-1" || named === "windows-1252") return named;
  throw new Broken("encoding");
}
