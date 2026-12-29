import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService } from '../../../core/api.service';
import { apiErrorMessage } from '../data/tickets-api';
import { formatDay, toIso } from '../state/period';

export type UploadKeyStatus = 'active' | 'revoked' | 'inactive';

/** An upload key as the API lists it. The token itself is never part of it. */
export interface UploadKey {
  id: number;
  name: string;
  /** The creator's full name, or null once that user is deleted. */
  created_by: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  status: UploadKeyStatus;
}

/** The answer to creating a key: the only time its token is ever sent. */
export interface CreatedUploadKey extends UploadKey {
  token: string;
}

export const KEY_NAME_MAX = 60;

const STATUS_LABEL: Record<UploadKeyStatus, string> = { active: 'Active', inactive: 'Inactive', revoked: 'Revoked' };

/** Upload keys (admins only): what a scheduled job uses to send ServiceNow exports to POST /api/tickets/upload. */
@Injectable({ providedIn: 'root' })
export class UploadKeysApi {
  private readonly api = inject(ApiService);

  /** Newest first, revoked ones included. */
  list(): Observable<UploadKey[]> {
    return this.api.get<UploadKey[]>('/upload-keys');
  }

  create(name: string): Observable<CreatedUploadKey> {
    return this.api.post<CreatedUploadKey>('/upload-keys', { name });
  }

  /** Revoking twice is harmless: the answer is the key, revoked. */
  revoke(id: number): Observable<UploadKey> {
    return this.api.delete<UploadKey>(`/upload-keys/${id}`);
  }
}

/** The API's rule for a key name: 1 to 60 characters once trimmed. */
export function validKeyName(name: string): boolean {
  const length = name.trim().length;
  return length >= 1 && length <= KEY_NAME_MAX;
}

/** The key as the list keeps it: everything but the token. */
export function withoutToken(k: CreatedUploadKey): UploadKey {
  return {
    id: k.id,
    name: k.name,
    created_by: k.created_by,
    created_at: k.created_at,
    last_used_at: k.last_used_at,
    revoked_at: k.revoked_at,
    status: k.status,
  };
}

export function statusLabel(status: UploadKeyStatus): string {
  return STATUS_LABEL[status] ?? status;
}

/** What a status means, for the label's tooltip. */
export function statusHint(k: UploadKey): string {
  if (k.status === 'revoked') return k.revoked_at ? `Revoked ${stampTime(k.revoked_at)}` : 'Revoked';
  if (k.status === 'inactive') return 'Stopped because the admin who made it is disabled or no longer an admin';
  return 'Works for uploads only';
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** An API timestamp as a Date. SQLite drops the zone, so a stamp without one is UTC. */
function parseStamp(stamp: string): Date | null {
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(stamp) ? stamp : `${stamp}Z`;
  const d = new Date(zoned);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** '5 Oct 2026' in this browser's time zone. */
export function stampDay(stamp: string): string {
  const d = parseStamp(stamp);
  return d ? formatDay(toIso(d)) : stamp;
}

/** '5 Oct 2026 at 00:01' in this browser's time zone. */
export function stampTime(stamp: string): string {
  const d = parseStamp(stamp);
  return d ? `${formatDay(toIso(d))} at ${pad(d.getHours())}:${pad(d.getMinutes())}` : stamp;
}

/**
 * A failed upload-key request in plain words. `invalid` says what a 422 means for this call
 * (FastAPI sends a list of field errors there, not a sentence).
 */
export function keyErrorMessage(e: unknown, fallback: string, invalid = fallback): string {
  if (e instanceof HttpErrorResponse) {
    if (e.status === 403) return 'Only admins can manage upload keys.';
    if (e.status === 429) return 'Too many changes in a short time. Wait a minute and try again.';
    if (e.status === 422) return apiErrorMessage(e, invalid);
  }
  return apiErrorMessage(e, fallback);
}
