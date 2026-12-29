import { AGREEMENT } from './agreement';
import { LegalDocument } from './document';
import { PRIVACY } from './privacy';
import { TERMS } from './terms';

const words = (document: LegalDocument): string => document.blocks.flatMap(({ heading, text, list }) => [heading, text, ...(list ?? [])]).filter(Boolean).join('\n');

describe('the documents', () => {
  for (const document of [TERMS, PRIVACY, AGREEMENT]) {
    it(`${document.title}: has no dash or middle dot, and nothing left of the product it was adapted from`, () => {
      expect(words(document)).not.toMatch(/[\u2013\u2014\u00b7]/);
      expect(words(document)).not.toMatch(/\breview|coach|cycle|questionnaire|anonym/i);
      expect(words(document)).toContain('Personal Data Protection Act 2012 (PDPA)');
    });
  }

  it('say where the data is, who else handles it, and that it cannot be restored', () => {
    for (const document of [PRIVACY, AGREEMENT]) {
      expect(words(document)).toMatch(/Supabase.*Singapore region/);
      expect(words(document)).toContain('European Union');
      expect(words(document)).toContain('Groq, United States');
      expect(words(document)).toMatch(/cannot restore/);
    }
  });
});
