import { NewPerson } from './hosted.service';

/** The function takes this many at once. */
export const MOST = 50;

export interface Row {
  readonly email: string;
  readonly full_name: string;
  readonly profile_id: number | null;
}

export const EMPTY: Row = { email: '', full_name: '', profile_id: null };

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

const nameFrom = (email: string): string =>
  email.split('@')[0].split(/[._-]+/).filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');

/**
 * People in a pasted list, one a line: 'ann@example.com', 'Ann Lee, ann@example.com', a row of a sheet, or
 * 'Ann Lee <ann@example.com>'. Without a name, one is made of the address, to be corrected before it is sent.
 */
export function peopleIn(text: string): Row[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const parts = line.split(/[,;\t<>]+/).map((part) => part.trim()).filter(Boolean);
    const email = parts.find((part) => EMAIL.test(part));
    if (!email) return [];
    return [{ ...EMPTY, email, full_name: parts.find((part) => part !== email && !EMAIL.test(part)) ?? nameFrom(email) }];
  });
}

export const isFilled = (row: Row): boolean => !!(row.email.trim() || row.full_name.trim());

/** The first thing that is wrong with the list, or null. */
export function wrongWith(rows: readonly Row[]): string | null {
  const filled = rows.filter(isFilled);
  if (!filled.length) return 'Give at least one e-mail address.';
  if (filled.length > MOST) return `Add up to ${MOST} people at a time.`;
  for (const { email, full_name } of filled) {
    if (!EMAIL.test(email.trim())) return `${email.trim() || full_name} needs a whole e-mail address.`;
    if (!full_name.trim()) return `Give a name for ${email.trim()}.`;
  }
  return null;
}

export const toSend = (rows: readonly Row[]): NewPerson[] =>
  rows.filter(isFilled).map(({ email, full_name, profile_id }) => ({ email: email.trim(), full_name: full_name.trim(), title: '', profile_id }));
