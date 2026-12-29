import { citedRefs, inline, parseAnswer } from './answer-format';
import { SseReader } from './chat-stream';

describe('answer-format', () => {
  it('lays out paragraphs, a heading before a list, numbered steps and bullets', () => {
    const blocks = parseAnswer(
      'You need your key for this.\n\n1. Type the key in. [KB0000003]\n2. Raise a ticket.\n\nAfter you get in:\n- Restart it. [KB0000004]\n- Tell IT.',
    );
    expect(blocks.map((b) => b.kind)).toEqual(['p', 'ol', 'h', 'ul']);
    const ol = blocks[1] as { kind: 'ol'; start: number; items: unknown[] };
    expect(ol.start).toBe(1);
    expect(ol.items.length).toBe(2);
  });

  it('keeps an indented line with the step above it', () => {
    const blocks = parseAnswer('1. Open Outlook\n   then choose File.\n2. Click OK');
    const ol = blocks[0] as { kind: 'ol'; items: { kind: string; text?: string }[][] };
    expect(ol.items.length).toBe(2);
    expect(ol.items[0].map((t) => t.text).join('')).toBe('Open Outlook then choose File.');
  });

  it('picks out citations (single and grouped), links without trailing punctuation, and bold', () => {
    expect(inline('See [KB0000001] and [KB0000004, INC0012345].')).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'cite', refs: ['KB0000001'] },
      { kind: 'text', text: ' and ' },
      { kind: 'cite', refs: ['KB0000004', 'INC0012345'] },
      { kind: 'text', text: '.' },
    ]);
    expect(inline('Go to https://aka.ms/mfasetup. Then **Next**')).toEqual([
      { kind: 'text', text: 'Go to ' },
      { kind: 'link', href: 'https://aka.ms/mfasetup', text: 'https://aka.ms/mfasetup' },
      { kind: 'text', text: '.' },
      { kind: 'text', text: ' Then ' },
      { kind: 'strong', text: 'Next' },
    ]);
  });

  it('leaves a half-streamed citation as text and never produces markup', () => {
    expect(inline('Open the cover [KB00')).toEqual([{ kind: 'text', text: 'Open the cover [KB00' }]);
    expect(inline('<img src=x onerror=alert(1)>')).toEqual([{ kind: 'text', text: '<img src=x onerror=alert(1)>' }]);
  });

  it('lists the cited references in the order the answer first cites them', () => {
    expect(citedRefs('1. A [KB2]\n2. B [KB0000002]\nSee [KB0000001, KB0000002] and [INC0000009]')).toEqual(['KB0000002', 'KB0000001', 'INC0000009']);
  });

  it('cites a ticket of any system it was given as a source', () => {
    const refs = ['Zendesk 1', 'Zendesk 12', 'Ticket A+1'];
    expect(citedRefs('Restart it [Zendesk 12, Zendesk 1] or [Ticket A+1], not [Zendesk 3].', refs)).toEqual(['Zendesk 12', 'Zendesk 1', 'Ticket A+1']);
  });

  it('cites past cases', () => expect(citedRefs('Restart the printer [CASE1].')).toEqual(['CASE1']));
});

describe('SseReader', () => {
  it('returns each event once, and waits for an event that has not fully arrived', () => {
    const r = new SseReader();
    let text = 'event: sources\ndata: {"id":4,"sources":[]}\n\nevent: delta\ndata: {"text":"Hel';
    expect(r.feed(text)).toEqual([{ event: 'sources', data: { id: 4, sources: [] } }]);
    text += 'lo"}\n\n';
    expect(r.feed(text)).toEqual([{ event: 'delta', data: { text: 'Hello' } }]);
    expect(r.feed(text)).toEqual([]);
    text += 'event: done\ndata: {"id":4,"cited":[],"matched":true}\n\n';
    expect(r.feed(text)).toEqual([{ event: 'done', data: { id: 4, cited: [], matched: true } }]);
  });
});
