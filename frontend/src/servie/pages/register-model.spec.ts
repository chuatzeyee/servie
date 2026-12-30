import { Registration, addressAtOnce, missing, registrationBody, suggestAddress } from './register-model';

const FORM: Registration = {
  name: ' Northwind ', address: 'northwind', timezone: 'Asia/Singapore', officerName: 'Priya Nair', officerEmail: ' dpo@example.com ', officerPhone: '',
  inSingapore: true, accepts: true,
};
const FREE = { kind: 'free' } as const;

describe('registering an organisation', () => {
  it('suggests an address made of the name', () => {
    expect(suggestAddress('Northwind Traders Pte. Ltd.')).toBe('northwind-traders-pte-ltd');
    expect(suggestAddress('  Café  Été ')).toBe('cafe-ete');
    expect(suggestAddress('株式会社')).toBe('');
    expect(suggestAddress(`${'a'.repeat(31)} b`)).toBe('a'.repeat(31));
  });

  it('knows at once what can never be an address', () => {
    expect(addressAtOnce('')).toEqual({ kind: 'empty' });
    expect(addressAtOnce('ab')?.kind).toBe('refused');
    expect(addressAtOnce('north--wind')?.kind).toBe('refused');
    expect(addressAtOnce('northwind')).toBeNull();
  });

  it('says what is missing, in the order of the form', () => {
    const bare: Registration = { ...FORM, name: ' ', officerName: '', officerEmail: 'x', officerPhone: 'call me', inSingapore: false, accepts: false };
    const steps: [Partial<Registration>, RegExp][] = [
      [{}, /name of your organisation/], [{ name: 'N' }, /name of your data protection officer/], [{ officerName: 'P' }, /email address/],
      [{ officerEmail: 'dpo@example.com' }, /phone/], [{ officerPhone: '' }, /Singapore/], [{ inSingapore: true }, /terms/],
    ];
    let form = bare;
    for (const [change, says] of steps) {
      form = { ...form, ...change };
      expect(missing(form, FREE)).toMatch(says);
    }
    expect(missing({ ...form, accepts: true }, FREE)).toBeNull();
  });

  it('waits for no answer about the address, but takes no refusal', () => {
    expect(missing(FORM, { kind: 'unknown' })).toBeNull();
    expect(missing(FORM, { kind: 'refused', why: 'This address is taken.' })).toBe('This address is taken.');
    expect(missing(FORM, { kind: 'empty' })).toBe('Choose an address.');
  });

  it('sends the versions that were shown, and nothing around the words', () => {
    expect(registrationBody(FORM, 'servie-1', 'servie-2')).toEqual({
      name: 'Northwind', address: 'northwind', timezone: 'Asia/Singapore',
      declaration: { in_singapore: true, terms: 'servie-1', dpa: 'servie-2', officer: { name: 'Priya Nair', email: 'dpo@example.com', phone: '' } },
    });
  });
});
