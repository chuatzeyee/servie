// Minimal markdown for the AI summary: headings, paragraphs, bullet/numbered lists, **bold** and _italic_.
// Parsed into plain data and rendered by Angular text interpolation, so no HTML is ever injected.

export interface MdSpan {
  text: string;
  strong: boolean;
  em: boolean;
}

export type MdBlock =
  | { kind: 'h'; spans: MdSpan[] }
  | { kind: 'p'; spans: MdSpan[] }
  | { kind: 'ul' | 'ol'; items: MdSpan[][] };

type ListKind = 'ul' | 'ol';

const HEADING = /^#{1,6}\s+(.*)$/;
const BULLET = /^[-*•]\s+(.*)$/;
const NUMBERED = /^\d+[.)]\s+(.*)$/;
// **bold** | _italic_ / *italic* not glued to word characters (keeps snake_case intact)
const INLINE = /\*\*(.+?)\*\*|(?<![\w])_(?!\s)(.+?)_(?![\w])|(?<![\w*])\*(?![\s*])(.+?)\*(?![\w*])/g;

/** Inline emphasis as spans; text between matches stays plain. */
export function parseInline(line: string): MdSpan[] {
  const spans: MdSpan[] = [];
  let last = 0;
  for (const m of line.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) spans.push({ text: line.slice(last, at), strong: false, em: false });
    spans.push(m[1] !== undefined
      ? { text: m[1], strong: true, em: false }
      : { text: m[2] ?? m[3] ?? '', strong: false, em: true });
    last = at + m[0].length;
  }
  if (last < line.length) spans.push({ text: line.slice(last), strong: false, em: false });
  return spans;
}

function listItem(line: string): { kind: ListKind; text: string } | null {
  const bullet = BULLET.exec(line);
  if (bullet) return { kind: 'ul', text: bullet[1] };
  const numbered = NUMBERED.exec(line);
  return numbered ? { kind: 'ol', text: numbered[1] } : null;
}

/** Blocks in reading order. Consecutive list lines of one kind form one list. */
export function parseMarkdown(md: string): MdBlock[] {
  const blocks: MdBlock[] = [];
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const item = listItem(line);
    const prev = blocks.at(-1);
    if (item && prev && (prev.kind === 'ul' || prev.kind === 'ol') && prev.kind === item.kind) {
      blocks[blocks.length - 1] = { kind: item.kind, items: [...prev.items, parseInline(item.text)] };
    } else if (item) {
      blocks.push({ kind: item.kind, items: [parseInline(item.text)] });
    } else {
      const heading = HEADING.exec(line);
      blocks.push(heading ? { kind: 'h', spans: parseInline(heading[1]) } : { kind: 'p', spans: parseInline(line) });
    }
  }
  return blocks;
}
