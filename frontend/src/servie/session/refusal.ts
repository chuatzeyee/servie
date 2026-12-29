import { HttpErrorResponse } from '@angular/common/http';

/** Why the function lets nobody of this account in here at the moment. */
export type Refusal =
  | { readonly kind: 'signed-out' | 'not-added' | 'inactive' | 'suspended' | 'unreachable' }
  | { readonly kind: 'paused'; readonly until: string };

const PAUSED = /^Servie is paused until (\d{1,2} [A-Z][a-z]+ \d{4})$/;

/**
 * What an answer says of the caller's way in, in the words of supabase/migrations/0004; null when it is
 * about something else, which the page that asked deals with.
 */
export function refusalOf({ status, error }: HttpErrorResponse): Refusal | null {
  const detail: unknown = (error as { detail?: unknown } | null)?.detail;
  const until = typeof detail === 'string' ? PAUSED.exec(detail)?.[1] : undefined;
  if (status === 503 && until) return { kind: 'paused', until };
  if (status === 401) return { kind: detail === 'Account not active' ? 'inactive' : 'signed-out' };
  if (status === 403 && detail === 'This account is not in that organisation') return { kind: 'not-added' };
  if (status === 403 && detail === 'This organisation is suspended') return { kind: 'suspended' };
  return null;
}
