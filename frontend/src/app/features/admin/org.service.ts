import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { JobTitle, Org, OrgRole, OrgTeam } from '../../core/models';

/** Org structure: job titles, teams and their roles. One method per `/api/org` endpoint. */
@Injectable({ providedIn: 'root' })
export class OrgService {
  private api = inject(ApiService);

  load(): Promise<Org> {
    return firstValueFrom(this.api.get<Org>('/org'));
  }

  // ---- titles ----

  createTitle(name: string): Promise<JobTitle> {
    return firstValueFrom(this.api.post<JobTitle>('/org/titles', { name }));
  }

  updateTitle(id: number, patch: { name?: string; sort?: number }): Promise<JobTitle> {
    return firstValueFrom(this.api.patch<JobTitle>(`/org/titles/${id}`, patch));
  }

  deleteTitle(id: number): Promise<void> {
    return firstValueFrom(this.api.delete<void>(`/org/titles/${id}`));
  }

  reorderTitles(ids: number[]): Promise<JobTitle[]> {
    return firstValueFrom(this.api.put<JobTitle[]>('/org/titles/order', { ids }));
  }

  // ---- teams ----

  createTeam(name: string): Promise<OrgTeam> {
    return firstValueFrom(this.api.post<OrgTeam>('/org/teams', { name }));
  }

  updateTeam(id: number, patch: { name?: string; leader_id?: number | null }): Promise<OrgTeam> {
    return firstValueFrom(this.api.patch<OrgTeam>(`/org/teams/${id}`, patch));
  }

  deleteTeam(id: number): Promise<void> {
    return firstValueFrom(this.api.delete<void>(`/org/teams/${id}`));
  }

  // ---- roles ----

  createRole(input: { team_id: number; name: string; lead_id?: number | null }): Promise<OrgRole> {
    return firstValueFrom(this.api.post<OrgRole>('/org/roles', input));
  }

  updateRole(
    id: number,
    patch: { name?: string; team_id?: number; lead_id?: number | null },
  ): Promise<OrgRole> {
    return firstValueFrom(this.api.patch<OrgRole>(`/org/roles/${id}`, patch));
  }

  deleteRole(id: number): Promise<void> {
    return firstValueFrom(this.api.delete<void>(`/org/roles/${id}`));
  }

  setRoleMembers(id: number, userIds: number[]): Promise<OrgRole> {
    return firstValueFrom(this.api.put<OrgRole>(`/org/roles/${id}/members`, { user_ids: userIds }));
  }
}
