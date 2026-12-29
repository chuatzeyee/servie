/**
 * The chatbot's plain-text answer as blocks to render: paragraphs, short headings ("After you get
 * in:"), numbered steps and bullets, with citations ([KB0000001], [KB1, INC2]), links and **bold**
 * picked out. Never HTML: every piece is rendered as text by the template, so a model's output
 * cannot inject markup. Safe to call on a half-streamed answer (an unfinished citation stays text).
 */

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; text: string }
  | { kind: 'cite'; refs: string[] }
  | { kind: 'link'; href: string; text: string };

export type Block =
  | { kind: 'p'; inline: Inline[] }
  | { kind: 'h'; inline: Inline[] }
  | { kind: 'ol'; start: number; items: Inline[][] }
  | { kind: 'ul'; items: Inline[][] };

const REF = '(?:(?:KB|INC)\\d{7}|CASE\\d{1,2})';
/** `refs`: the answer's sources, as a ticket of any system can be one ("Zendesk 12"). */
function inlinePattern(refs: readonly string[]): RegExp {
  const known = refs.map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); // each as it is written
  const ref = `(?:${[REF, ...known].join('|')})`;
  return new RegExp(
    `\\[(${ref}(?:\\s*[,;]\\s*${ref})*)\\]` + // 1: citations
      '|(https?:\\/\\/[^\\s<>()\\[\\]]+)' + // 2: a link
      '|\\*\\*([^*\\n]+)\\*\\*', // 3: bold
    'g',
  );
}
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const BULLET = /^\s*[-*]\s+(.*)$/;
const HEADING_MAX = 60;

export function inline(text: string, pattern = inlinePattern([])): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index! > at) out.push({ kind: 'text', text: text.slice(at, m.index) });
    if (m[1]) {
      out.push({ kind: 'cite', refs: m[1].split(/\s*[,;]\s*/) });
    } else if (m[2]) {
      const href = m[2].replace(/[.,;:!?'"]+$/, ''); // a sentence's full stop is not part of the link
      out.push({ kind: 'link', href, text: href });
      if (href.length < m[2].length) out.push({ kind: 'text', text: m[2].slice(href.length) });
    } else {
      out.push({ kind: 'strong', text: m[3] });
    }
    at = m.index! + m[0].length;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) });
  return out;
}

export function parseAnswer(text: string, refs: readonly string[] = []): Block[] {
  const pattern = inlinePattern(refs);
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'p', inline: inline(para.join('\n'), pattern) });
    para = [];
  };
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    const last = blocks[blocks.length - 1];
    const num = NUMBERED.exec(line);
    const bullet = num ? null : BULLET.exec(line);
    if (!line.trim()) {
      flush();
    } else if (num) {
      flush();
      if (last?.kind === 'ol') last.items.push(inline(num[2], pattern));
      else blocks.push({ kind: 'ol', start: Number(num[1]), items: [inline(num[2], pattern)] });
    } else if (bullet) {
      flush();
      if (last?.kind === 'ul') last.items.push(inline(bullet[1], pattern));
      else blocks.push({ kind: 'ul', items: [inline(bullet[1], pattern)] });
    } else if (/^\s+\S/.test(raw) && !para.length && (last?.kind === 'ol' || last?.kind === 'ul')) {
      // an indented line under a step continues that step
      last.items[last.items.length - 1].push({ kind: 'text', text: ' ' }, ...inline(line.trim(), pattern));
    } else if (line.endsWith(':') && line.length <= HEADING_MAX && !para.length && isListNext(lines, i)) {
      blocks.push({ kind: 'h', inline: inline(line, pattern) });
    } else {
      para.push(line);
    }
  });
  flush();
  return blocks;
}

function isListNext(lines: string[], i: number): boolean {
  const next = lines.slice(i + 1).find((l) => l.trim());
  return next !== undefined && (NUMBERED.test(next) || BULLET.test(next));
}

/** The references an answer cites, in the order it first cites them. */
export function citedRefs(text: string, refs: readonly string[] = []): string[] {
  const seen: string[] = [];
  for (const block of parseAnswer(text, refs)) {
    const groups = block.kind === 'ol' || block.kind === 'ul' ? block.items : [block.inline];
    for (const tok of groups.flat()) {
      if (tok.kind === 'cite') for (const r of tok.refs) if (!seen.includes(r)) seen.push(r);
    }
  }
  return seen;
}
