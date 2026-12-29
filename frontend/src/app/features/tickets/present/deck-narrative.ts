// Carries the AI summary's recommended actions from the Brief to the deck's Takeaways slide.
import { Injectable, signal } from '@angular/core';
import type { GeneratedSummary } from '../brief/ai-summary.component';
import { MdBlock, MdSpan, parseMarkdown } from '../brief/markdown';
import { InsightQuery } from '../models';

export const MAX_ACTIONS = 3;
/** A heading or short bold lead-in line that introduces the actions list. */
const ACTIONS_TITLE = /\b(actions?|recommend\w*|next steps?)\b/i;
const LEAD_IN_MAX = 60;

const plain = (spans: MdSpan[]): string => spans.map((s) => s.text).join('').trim();

function opensActions(b: MdBlock): boolean {
  if (b.kind === 'h') return ACTIONS_TITLE.test(plain(b.spans));
  if (b.kind !== 'p') return false;
  const text = plain(b.spans);
  return text.length <= LEAD_IN_MAX && b.spans.every((s) => s.strong || !s.text.trim()) && ACTIONS_TITLE.test(text);
}

/** The first few list items under the narrative's actions heading, as plain text; none when it has no such section. */
export function narrativeActions(md: string): string[] {
  const blocks = parseMarkdown(md);
  const start = blocks.findIndex(opensActions);
  if (start < 0) return [];
  const actions: string[] = [];
  for (const b of blocks.slice(start + 1)) {
    if (b.kind === 'h') break;
    if (b.kind === 'ul' || b.kind === 'ol') actions.push(...b.items.map(plain).filter((t) => t !== ''));
  }
  return actions.slice(0, MAX_ACTIONS);
}

function samePeriod(a: InsightQuery, b: InsightQuery): boolean {
  return a.scope === b.scope && a.date_from === b.date_from && a.date_to === b.date_to;
}

/**
 * The last AI summary generated in this browser tab. The Brief hands it over with `remember`;
 * the deck reads the actions only for the same scope and dates, so a summary never leaks into another period.
 */
@Injectable({ providedIn: 'root' })
export class DeckNarrative {
  private readonly last = signal<GeneratedSummary | null>(null);

  remember(summary: GeneratedSummary): void {
    this.last.set(summary);
  }

  /** The figures it was written from no longer stand. */
  clear(): void {
    this.last.set(null);
  }

  actionsFor(query: InsightQuery): string[] {
    const s = this.last();
    return s && samePeriod(s.query, query) ? narrativeActions(s.analysis.analysis) : [];
  }
}
