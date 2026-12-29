import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import {
  AccessLevel,
  AccessModuleDef,
  AccessProfileSummary,
  AccessScope,
  HistoryKind,
  HistoryRow,
  UserAccess,
  UserOverrides,
} from '../../core/models';

export interface GrantPatch {
  level: AccessLevel;
  scope?: AccessScope | null;
}

export interface HistoryQuery {
  user_id?: number;
  kind?: HistoryKind;
  limit?: number;
  before_id?: number;
}

/** Access profiles, per-person overrides, and the access-history feed: one method per
 * `/api/access` endpoint. */
@Injectable({ providedIn: 'root' })
export class AccessService {
  private api = inject(ApiService);

  listModules(): Promise<AccessModuleDef[]> {
    return firstValueFrom(this.api.get<AccessModuleDef[]>('/access/modules'));
  }

  listProfiles(): Promise<AccessProfileSummary[]> {
    return firstValueFrom(this.api.get<AccessProfileSummary[]>('/access/profiles'));
  }

  createProfile(name: string, copyFrom?: number): Promise<AccessProfileSummary> {
    return firstValueFrom(
      this.api.post<AccessProfileSummary>('/access/profiles', { name, copy_from: copyFrom ?? null }),
    );
  }

  updateProfile(
    id: number,
    patch: { name?: string; grants?: Record<string, GrantPatch> },
  ): Promise<AccessProfileSummary> {
    return firstValueFrom(this.api.patch<AccessProfileSummary>(`/access/profiles/${id}`, patch));
  }

  deleteProfile(id: number): Promise<void> {
    return firstValueFrom(this.api.delete<void>(`/access/profiles/${id}`));
  }

  setUserProfile(userId: number, profileId: number): Promise<UserAccess> {
    return firstValueFrom(
      this.api.put<UserAccess>(`/access/users/${userId}/profile`, { profile_id: profileId }),
    );
  }

  getUserAccess(userId: number): Promise<UserAccess> {
    return firstValueFrom(this.api.get<UserAccess>(`/access/users/${userId}`));
  }

  setUserOverrides(userId: number, overrides: UserOverrides): Promise<UserAccess> {
    return firstValueFrom(
      this.api.put<UserAccess>(`/access/users/${userId}/overrides`, { overrides }),
    );
  }

  resetToProfile(userId: number): Promise<UserAccess> {
    return this.setUserOverrides(userId, {});
  }

  history(query: HistoryQuery = {}): Promise<HistoryRow[]> {
    const params: Record<string, string | number> = {};
    if (query.user_id !== undefined) params['user_id'] = query.user_id;
    if (query.kind) params['kind'] = query.kind;
    if (query.limit !== undefined) params['limit'] = query.limit;
    if (query.before_id !== undefined) params['before_id'] = query.before_id;
    return firstValueFrom(this.api.get<HistoryRow[]>('/access/history', params));
  }
}
