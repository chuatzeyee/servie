// A zip file from texts, packed as they come.
import { createGzip } from "node:zlib";

export interface Part {
  name: string;
  packed: Uint8Array[];
  crc: number;
  size: number;
}

const HEAD = 10, TAIL = 8;  // of gzip, which counts the checksum that a zip needs

export class Packer {
  // the fastest there is: packing takes most of the processor time of a large file
  private readonly stream = createGzip({ level: 1 });
  private readonly pieces: Uint8Array[] = [];
  private readonly ended: Promise<void>;

  constructor() {
    this.stream.on("data", (piece: Uint8Array) => this.pieces.push(piece));
    this.ended = new Promise((done, failed) => this.stream.on("end", done).on("error", failed));
  }

  add(text: string): Promise<void> {
    return new Promise((done, failed) => this.stream.write(text, "utf8", (problem?: Error | null) => problem ? failed(problem) : done()));
  }

  async end(name: string): Promise<Part> {
    this.stream.end();
    await this.ended;
    const { pieces } = this;
    // the ends of gzip off: they may lie across two pieces
    const length = pieces.reduce((n, piece) => n + piece.length, 0), tail = new Uint8Array(TAIL), packed: Uint8Array[] = [];
    let at = 0;
    for (const piece of pieces) {
      const body = piece.subarray(Math.max(0, HEAD - at), Math.max(0, length - TAIL - at));
      if (body.length) packed.push(body);
      for (let i = Math.max(0, length - TAIL - at); i < piece.length; i += 1) tail[at + i - (length - TAIL)] = piece[i];
      at += piece.length;
    }
    const view = new DataView(tail.buffer);
    return { name, packed, crc: view.getUint32(0, true), size: view.getUint32(4, true) };
  }

  async whole(name: string, text: string): Promise<Part> {
    await this.add(text);
    return await this.end(name);
  }
}

const NAMED = 30, LISTED = 46, ENDED = 22;
const DATE = 33;  // the first of January 1980, the earliest there is

export function zip(parts: readonly Part[]): Blob {
  const pieces: BlobPart[] = [], directory: BlobPart[] = [];
  let at = 0, listed = 0;
  for (const { name, packed, crc, size } of parts) {
    const title = new TextEncoder().encode(name), length = packed.reduce((n, piece) => n + piece.length, 0);
    const head = (signature: number, room: number, from: number) => {
      const view = new DataView(new ArrayBuffer(room));
      view.setUint32(0, signature, true);
      // the version needed, no flags, deflate, a date
      [20, 0, 8, 0, DATE].forEach((value, i) => view.setUint16(from + i * 2, value, true));
      [crc, length, size].forEach((value, i) => view.setUint32(from + 10 + i * 4, value, true));
      view.setUint16(from + 22, title.length, true);
      return view;
    };
    pieces.push(head(0x04034b50, NAMED, 4).buffer, title, ...packed);
    const entry = head(0x02014b50, LISTED, 6);
    entry.setUint16(4, 20, true);
    entry.setUint32(42, at, true);
    directory.push(entry.buffer, title);
    at += NAMED + title.length + length;
    listed += LISTED + title.length;
  }
  const end = new DataView(new ArrayBuffer(ENDED));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, parts.length, true);
  end.setUint16(10, parts.length, true);
  end.setUint32(12, listed, true);
  end.setUint32(16, at, true);
  return new Blob([...pieces, ...directory, end.buffer]);
}
