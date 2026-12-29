import { EMPTY, peopleIn, toSend, wrongWith } from './people-rows';

describe('the people to add', () => {
  it('are read from a pasted list, however it is written', () => {
    expect(peopleIn('ann@example.com\nBen Tan, ben@example.com\r\ncara@example.com\tCara Ong\nDev Rao <dev@example.com>;\n\nno address here')).toEqual([
      { ...EMPTY, email: 'ann@example.com', full_name: 'Ann' },
      { ...EMPTY, email: 'ben@example.com', full_name: 'Ben Tan' },
      { ...EMPTY, email: 'cara@example.com', full_name: 'Cara Ong' },
      { ...EMPTY, email: 'dev@example.com', full_name: 'Dev Rao' },
    ]);
    expect(peopleIn('mei-ling.goh@example.com')[0].full_name).toBe('Mei Ling Goh');
  });

  it('need an address and a name each, 50 at most', () => {
    expect(wrongWith([EMPTY])).toMatch(/at least one/);
    expect(wrongWith([{ ...EMPTY, email: 'ann', full_name: 'Ann' }])).toMatch(/whole e-mail address/);
    expect(wrongWith([{ ...EMPTY, email: 'ann@example.com' }])).toMatch(/Give a name/);
    const many = Array.from({ length: 51 }, (_, n) => ({ ...EMPTY, email: `p${n}@example.com`, full_name: 'P' }));
    expect(wrongWith(many)).toMatch(/50/);
    expect(wrongWith([...many.slice(1), EMPTY])).toBeNull();
  });

  it('are sent without the empty rows', () => {
    expect(toSend([{ email: ' ann@example.com ', full_name: ' Ann ', profile_id: 3 }, EMPTY])).toEqual([{ email: 'ann@example.com', full_name: 'Ann', title: '', profile_id: 3 }]);
  });
});
