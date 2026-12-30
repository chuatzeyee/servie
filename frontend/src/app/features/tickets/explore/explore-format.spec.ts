import { NEUTRAL_WORDS } from '../../../core/org-profile.service';
import { Explain } from '../models';
import {
  emptyReason,
  explainLines,
  formatDuration,
  formatStamp,
  highlightParts,
  splitStamp,
  suggestPattern,
} from './explore-format';

describe('explore-format', () => {
  describe('emptyReason', () => {
    const base = { from: '2026-09-21', dataThrough: '2026-07-13', periodCount: null, narrowed: true };

    it('blames the data, not the filters, when the period starts after the data ends', () => {
      expect(emptyReason(base)).toBe('period');
    });

    it('blames the data when the whole period has no tickets, even with filters set', () => {
      expect(emptyReason({ ...base, dataThrough: '2026-09-30', periodCount: 0 })).toBe('period');
    });

    it('blames the data when nothing has been uploaded yet', () => {
      expect(emptyReason({ ...base, dataThrough: null })).toBe('period');
    });

    it('blames the filters when the period has tickets (or its count is still loading)', () => {
      expect(emptyReason({ ...base, dataThrough: '2026-09-30', periodCount: 412 })).toBe('filters');
      expect(emptyReason({ ...base, dataThrough: '2026-09-30', periodCount: null })).toBe('filters');
    });

    it('is a period gap when nothing narrows the list', () => {
      expect(emptyReason({ ...base, dataThrough: '2026-09-30', periodCount: null, narrowed: false })).toBe('period');
    });
  });

  describe('splitStamp', () => {
    it('keeps a late-evening ticket on its own day, whatever the browser zone', () => {
      expect(splitStamp('2026-07-12T23:30:00')).toEqual({ day: '12 Jul 2026', time: '23:30' });
    });

    it('accepts a date without a time and rejects junk', () => {
      expect(splitStamp('2026-01-05')).toEqual({ day: '5 Jan 2026', time: '' });
      expect(splitStamp(null)).toBeNull();
      expect(splitStamp('not a date')).toBeNull();
    });

    it('formats a full stamp with a dash for missing values', () => {
      expect(formatStamp('2026-07-06T08:05:59')).toBe('6 Jul 2026, 08:05');
      expect(formatStamp(null)).toBe('-');
    });
  });

  describe('formatDuration', () => {
    it('uses minutes, hours or days with one decimal', () => {
      expect(formatDuration(0.5)).toBe('30 min');
      expect(formatDuration(4.94)).toBe('4.9 h');
      expect(formatDuration(47.9)).toBe('47.9 h');
      expect(formatDuration(50)).toBe('2.1 d');
      expect(formatDuration(1234 * 24)).toBe('1,234 d');
    });

    it('shows a dash when there is no resolution time', () => {
      expect(formatDuration(null)).toBe('-');
    });
  });

  describe('suggestPattern', () => {
    it('joins the three longest distinctive words, longest first', () => {
      expect(suggestPattern('Please help: the Printer on level 3 keeps JAMMING the paper tray')).toBe(
        '\\b(printer|jamming|level)\\b',
      );
    });

    it('lower-cases, de-duplicates and escapes regex characters', () => {
      expect(suggestPattern('Outlook.exe crashes. outlook.exe crashes!')).toBe('\\b(outlook\\.exe|crashes)\\b');
    });

    it('skips ticket numbers, emails, links and bare numbers', () => {
      expect(suggestPattern('See INC0012377 from tan@example.com https://x.example 123456 bitlocker recovery')).toBe(
        '\\b(bitlocker|recovery)\\b',
      );
    });

    it('skips asset tags and serial numbers', () => {
      expect(suggestPattern('PRN0312A HP Laserjet A10020030 projector flickering on win11')).toBe(
        '\\b(flickering|projector|laserjet)\\b',
      );
    });

    it('returns an empty pattern when nothing distinctive is left', () => {
      expect(suggestPattern('')).toBe('');
      expect(suggestPattern('Please help, thank you')).toBe('');
    });
  });

  describe('explainLines', () => {
    const base: Explain = {
      kind: { value: 'Issue', source: 'issue-words' },
      topic: {
        value: 'Printer Issue',
        source: 'rule',
        rule: { id: 7, kind: 'topic', pattern: '\\bprinter\\b', label: 'Printer Issue', priority: 33 },
      },
      application: { value: '', source: 'none', rule: null },
    };

    it('names the rule and its priority for a rule match', () => {
      const lines = explainLines(base, NEUTRAL_WORDS);
      expect(lines.map((l) => l.field)).toEqual(['Kind', 'Topic', 'Application']);
      expect(lines[1]).toEqual(
        jasmine.objectContaining({ value: 'Printer Issue', how: 'via rule', pattern: '\\bprinter\\b', note: 'priority 33' }),
      );
      expect(lines[0].how).toBe('issue words in the description');
      expect(lines[2]).toEqual(jasmine.objectContaining({ value: 'Not set', how: 'no application mentioned' }));
    });

    it('describes fallbacks and AI labels in words', () => {
      const lines = explainLines({
        ...base,
        topic: { value: 'Hardware (from category)', source: 'category-fallback', rule: null },
        application: { value: 'Zoom', source: 'ai', rule: null },
      }, NEUTRAL_WORDS);
      expect(lines[1].how).toBe('no rule matched, from the category');
      expect(lines[1].pattern).toBeNull();
      expect(lines[2].how).toBe('AI');
    });

    it("says why a ticket is an alert or not for IT in the organisation's words", () => {
      const words = { ...NEUTRAL_WORDS, alerts_reason: 'Pager alert', facilities_reason: 'Estates category' };
      const how = (source: 'monitoring-alert' | 'facilities-category'): string =>
        explainLines({ ...base, topic: { value: 'X', source, rule: null } }, words)[1].how;
      expect([how('monitoring-alert'), how('facilities-category')]).toEqual(['Pager alert', 'Estates category']);
      expect(explainLines({ ...base, kind: { value: 'Issue', source: 'monitoring-alert' } }, words)[0].how).toBe('Pager alert');
    });
  });

  describe('highlightParts', () => {
    it('marks every search word, case-insensitively, keeping the original text', () => {
      expect(highlightParts('Printer jam on PRINTER 3', 'printer')).toEqual([
        { text: 'Printer', hit: true },
        { text: ' jam on ', hit: false },
        { text: 'PRINTER', hit: true },
        { text: ' 3', hit: false },
      ]);
    });

    it('ignores one-letter words and regex characters in the search', () => {
      expect(highlightParts('a (b) c', 'a (b)')).toEqual([
        { text: 'a ', hit: false },
        { text: '(b)', hit: true },
        { text: ' c', hit: false },
      ]);
    });

    it('returns the text whole when there is nothing to mark', () => {
      expect(highlightParts('Email issue', '')).toEqual([{ text: 'Email issue', hit: false }]);
    });
  });
});
