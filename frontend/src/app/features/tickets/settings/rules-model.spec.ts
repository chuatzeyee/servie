import { Rule, RulePreview, RuleTest } from '../models';
import {
  groupRules,
  patternError,
  patternToWords,
  previewSummary,
  reclassifySummary,
  switchPatternMode,
  testVerdict,
  wordsToPattern,
} from './rules-model';

function rule(over: Partial<Rule>): Rule {
  return { id: 1, kind: 'topic', pattern: '\\bprinter\\b', label: 'Printer Issue', priority: 33, enabled: true, shipped: true, ...over };
}

describe('rules-model', () => {
  describe('words mode', () => {
    it('turns comma-separated words and phrases into one whole-word pattern', () => {
      expect(wordsToPattern(' paper jam, toner ,, Paper Jam ')).toBe('\\b(paper\\s+jam|toner)\\b');
    });

    it('escapes regex characters typed as words', () => {
      expect(wordsToPattern('c++, a.b')).toBe('\\b(c\\+\\+|a\\.b)\\b');
    });

    it('gives an empty pattern for no words', () => {
      expect(wordsToPattern(' , ')).toBe('');
    });

    it('reads a words pattern back, and refuses a real regex', () => {
      expect(patternToWords('\\b(paper\\s+jam|toner)\\b')).toBe('paper jam, toner');
      expect(patternToWords('\\b(c\\+\\+|a\\.b)\\b')).toBe('c++, a.b');
      expect(patternToWords('\\bprinter\\b')).toBe('printer');
      expect(patternToWords('\\bprint(er|ing)\\b')).toBeNull();
      expect(patternToWords('toner|ink')).toBeNull();
    });
  });

  describe('switchPatternMode', () => {
    const custom = '\\bprint(er|ing)\\b';

    it('keeps a real regex through a regex -> words -> regex round trip', () => {
      const toWords = switchPatternMode({ mode: 'regex', words: '', regex: custom }, 'words');
      expect(toWords.mode).toBe('words');
      expect(toWords.words).toBe('');
      expect(toWords.note).not.toBe('');
      const back = switchPatternMode(toWords, 'regex');
      expect(back.mode).toBe('regex');
      expect(back.regex).toBe(custom);
      expect(back.note).toBe('');
    });

    it('reads a words-shaped regex as words and rebuilds it on the way back', () => {
      const toWords = switchPatternMode({ mode: 'regex', words: '', regex: '\\b(paper\\s+jam|toner)\\b' }, 'words');
      expect(toWords).toEqual({ mode: 'words', words: 'paper jam, toner', regex: '\\b(paper\\s+jam|toner)\\b', note: '' });
      const edited = switchPatternMode({ ...toWords, words: 'toner, ink' }, 'regex');
      expect(edited.regex).toBe('\\b(toner|ink)\\b');
    });

    it('replaces a real regex only when words were typed after it', () => {
      const typed = switchPatternMode({ mode: 'words', words: 'scanner', regex: custom }, 'regex');
      expect(typed.regex).toBe('\\b(scanner)\\b');
    });

    it('clears a words-shaped regex when its words were cleared', () => {
      const cleared = switchPatternMode({ mode: 'words', words: ' ', regex: '\\btoner\\b' }, 'regex');
      expect(cleared.regex).toBe('');
    });

    it('does nothing when the mode is already selected', () => {
      const d = { mode: 'regex' as const, words: 'x', regex: custom };
      expect(switchPatternMode(d, 'regex')).toEqual({ ...d, note: '' });
    });
  });

  it('reports an invalid pattern and accepts a valid one', () => {
    expect(patternError('\\b(printer\\b')).not.toBe('');
    expect(patternError('\\bxyz\\b|acme')).toBe('');
    expect(patternError('   ')).toBe('Enter a pattern.');
  });

  describe('groupRules', () => {
    const rules = [
      rule({ id: 1, label: 'Printer Issue', priority: 33 }),
      rule({ id: 2, label: 'Printer Issue', pattern: 'toner', priority: 30, shipped: false }),
      rule({ id: 3, kind: 'app', label: 'Outlook', pattern: '\\boutlook\\b', priority: 5 }),
      rule({ id: 4, label: 'VPN or Remote Access', pattern: '\\bvpn\\b', priority: 20 }),
    ];
    const hits = { '1': 10, '2': 4, '3': 50, '4': 120 };
    const all = { q: '', kind: 'all', source: 'all' } as const;

    it('groups by kind and label, most hits first, rules by priority', () => {
      const groups = groupRules(rules, hits, all);
      expect(groups.map((g) => g.label)).toEqual(['VPN or Remote Access', 'Outlook', 'Printer Issue']);
      expect(groups[2].rules.map((r) => r.id)).toEqual([2, 1]);
      expect(groups[2].hits).toBe(14);
    });

    it('filters by search over label and pattern, kind and shipped/custom', () => {
      expect(groupRules(rules, hits, { ...all, q: 'TONER' }).map((g) => g.rules.map((r) => r.id))).toEqual([[2]]);
      expect(groupRules(rules, hits, { ...all, kind: 'app' }).map((g) => g.label)).toEqual(['Outlook']);
      expect(groupRules(rules, hits, { ...all, source: 'custom' }).map((g) => g.label)).toEqual(['Printer Issue']);
    });

    it('orders by label while hit counts are unknown', () => {
      const groups = groupRules(rules, null, all);
      expect(groups.map((g) => g.label)).toEqual(['Outlook', 'Printer Issue', 'VPN or Remote Access']);
      expect(groups[0].hits).toBeNull();
    });
  });

  it('summarises a preview in one line', () => {
    const p: RulePreview = { scanned: 9000, matches: 42, changes: 17, moves: [], samples: [] };
    expect(previewSummary(p)).toBe('Matches 42 tickets in the last 12 months, 17 would change');
    expect(previewSummary({ ...p, matches: 1, changes: 0 })).toBe('Matches 1 ticket in the last 12 months, none would change');
  });

  it('summarises a re-classify run', () => {
    expect(reclassifySummary({ reclassified: 12000, changed: 300, preserved: 4, moves: [] })).toBe(
      '12,000 tickets re-classified, 300 changed label, 4 AI or manual labels kept',
    );
  });

  describe('testVerdict', () => {
    const decided = (priority: number | null, id = 7): RuleTest => ({
      kind: 'Issue',
      topic: priority === null ? 'General Issue' : 'Printer Issue',
      application: '',
      trace: {
        kind: { value: 'Issue', source: 'issue-words' },
        topic: {
          value: priority === null ? 'General Issue' : 'Printer Issue',
          source: priority === null ? 'kind-fallback' : 'rule',
          rule: priority === null ? null : { id, kind: 'topic', pattern: 'x', label: 'Printer Issue', priority },
        },
        application: { value: '', source: 'none', rule: null },
      },
    });
    const draft = { kind: 'topic' as const, label: 'Toner', priority: 30, ruleId: null };

    it('says when the pattern does not match', () => {
      expect(testVerdict(draft, false, decided(null))).toEqual({ tone: 'miss', text: 'Your pattern does not match this text.' });
    });

    it('wins over a fallback or a later rule', () => {
      expect(testVerdict(draft, true, decided(null)).text).toBe('Matches: this ticket would become Toner.');
      expect(testVerdict(draft, true, decided(33)).tone).toBe('win');
    });

    it('names the rule that runs first', () => {
      expect(testVerdict(draft, true, decided(20))).toEqual({
        tone: 'lose',
        text: 'Matches, but “Printer Issue” (priority 20) runs first.',
      });
    });

    it('does not compete with the rule being edited', () => {
      expect(testVerdict({ ...draft, ruleId: 7 }, true, decided(20, 7)).tone).toBe('win');
    });
  });
});
