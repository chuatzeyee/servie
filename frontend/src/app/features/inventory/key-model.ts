import { HttpErrorResponse } from '@angular/common/http';
import { Warehouse } from '../../core/models';

export interface KeyIssue {
  id: number;
  holder: string;
  issued_by: { full_name: string };
  issued_at: string;
  due_back: string | null;
}

export interface WarehouseKey {
  id: number;
  registry_no: number | null;
  site: string;
  warehouse: Warehouse | null;
  label: string;
  code: string;
  copies: number;
  notes: string;
  open_issues: KeyIssue[];
}

export interface KeyDraft {
  warehouse_id: number | null;
  registry_no: number | null;
  site: string;
  label: string;
  code: string;
  copies: number;
  notes: string;
}

export function draftFromKey(k: WarehouseKey | null): KeyDraft {
  if (!k) {
    return { warehouse_id: null, registry_no: null, site: '', label: '', code: '', copies: 1, notes: '' };
  }
  return {
    warehouse_id: k.warehouse?.id ?? null,
    registry_no: k.registry_no,
    site: k.site,
    label: k.label,
    code: k.code,
    copies: k.copies,
    notes: k.notes,
  };
}

/** The API's own message when it sent one, otherwise the fallback. */
export function apiError(e: unknown, fallback: string): string {
  return e instanceof HttpErrorResponse && typeof e.error?.detail === 'string' ? e.error.detail : fallback;
}
