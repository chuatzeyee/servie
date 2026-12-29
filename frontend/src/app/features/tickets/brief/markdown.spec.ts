import { parseMarkdown } from './markdown';

describe('parseMarkdown', () => {
  it('parses headings, paragraphs, bullet and numbered lists', () => {
    const blocks = parseMarkdown('## Ticket Analysis\n\nTotal tickets: 100\n\n- Printer: 20\n- Outlook: 9\n\n1. Fix printers\n2. Train staff');
    expect(blocks.map((b) => b.kind)).toEqual(['h', 'p', 'ul', 'ol']);
    expect(blocks[0]).toEqual({ kind: 'h', spans: [{ text: 'Ticket Analysis', strong: false, em: false }] });
    const ul = blocks[2];
    expect(ul.kind === 'ul' ? ul.items.map((i) => i[0].text) : []).toEqual(['Printer: 20', 'Outlook: 9']);
    const ol = blocks[3];
    expect(ol.kind === 'ol' ? ol.items.length : 0).toBe(2);
  });

  it('marks bold and italic spans without touching snake_case words', () => {
    const [p] = parseMarkdown('**Printers** rose _sharply_ in file_name_here');
    expect(p.kind === 'p' ? p.spans : []).toEqual([
      { text: 'Printers', strong: true, em: false },
      { text: ' rose ', strong: false, em: false },
      { text: 'sharply', strong: false, em: true },
      { text: ' in file_name_here', strong: false, em: false },
    ]);
  });

  it('keeps markup characters as plain text (no HTML)', () => {
    const [p] = parseMarkdown('<script>alert(1)</script>');
    expect(p.kind === 'p' ? p.spans[0].text : '').toBe('<script>alert(1)</script>');
  });

  it('returns nothing for blank input', () => {
    expect(parseMarkdown('  \n\n')).toEqual([]);
  });
});
