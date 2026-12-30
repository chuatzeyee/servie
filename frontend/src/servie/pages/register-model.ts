import { isAddress } from '../session/place';

export const NAME_MAX = 120;
export const ADDRESS_MAX = 32;

/** An address made of a name: 'Northwind Traders Pte. Ltd.' gives 'northwind-traders-pte-ltd'. */
export function suggestAddress(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, ADDRESS_MAX)
    .replace(/^-+|-+$/g, '');
}

/** What is known of an address, as it is typed. */
export type AddressState =
  | { readonly kind: 'empty' | 'checking' | 'free' | 'unknown' }
  | { readonly kind: 'refused'; readonly why: string };

const SHAPE = 'Use 3 to 32 lower-case letters, numbers and single hyphens. Start and end with a letter or a number.';

/** What needs no question to the server; null where it has to be asked. */
export function addressAtOnce(address: string): AddressState | null {
  if (!address) return { kind: 'empty' };
  return isAddress(address) ? null : { kind: 'refused', why: SHAPE };
}

export interface Registration {
  readonly name: string;
  readonly address: string;
  readonly timezone: string;
  readonly officerName: string;
  readonly officerEmail: string;
  readonly officerPhone: string;
  readonly inSingapore: boolean;
  readonly accepts: boolean;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^(\+?[0-9][0-9 ()-]{5,28})?$/;

/** The first thing that is missing, in the order of the form; null when it can be sent. */
export function missing(form: Registration, address: AddressState): string | null {
  if (!form.name.trim()) return 'Enter the name of your organisation.';
  if (address.kind === 'empty') return 'Choose an address.';
  if (address.kind === 'refused') return address.why;
  if (!form.officerName.trim()) return 'Enter the name of your data protection officer.';
  if (!EMAIL.test(form.officerEmail.trim())) return 'Enter the email address of your data protection officer.';
  if (!PHONE.test(form.officerPhone.trim())) return 'Check the phone number, or leave it empty.';
  if (!form.inSingapore) return 'Servie is for organisations in Singapore. Tick the box if yours is.';
  if (!form.accepts) return 'Read and accept the terms and the data processing agreement.';
  return null;
}

/** The body of `POST /api/organisations`. */
export const registrationBody = (form: Registration, terms: string, agreement: string) => ({
  name: form.name.trim(),
  address: form.address,
  timezone: form.timezone,
  declaration: {
    in_singapore: form.inSingapore,
    terms,
    dpa: agreement,
    officer: { name: form.officerName.trim(), email: form.officerEmail.trim(), phone: form.officerPhone.trim() },
  },
});
