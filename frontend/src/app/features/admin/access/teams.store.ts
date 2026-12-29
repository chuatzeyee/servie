import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../../core/api.service';
import { JobTitle, OrgRole, OrgTeam, User } from '../../../core/models';
import { parseErrorDetail } from '../admin-error.util';
import { OrgService } from '../org.service';

/** A role with the team it is in. */
export interface Seat {
  readonly team: OrgTeam;
  readonly role: OrgRole;
}

/** What the Teams & Roles tab shows and every change it makes. After each change the server is read again. */
@Injectable()
export class TeamsStore {
  private readonly org = inject(OrgService);
  private readonly api = inject(ApiService);

  readonly teams = signal<OrgTeam[]>([]);
  readonly titles = signal<JobTitle[]>([]);
  readonly users = signal<User[]>([]);
  readonly loaded = signal(false);
  readonly error = signal('');

  readonly active = computed(() => this.users().filter((u) => u.status === 'active'));
  readonly seats = computed<Seat[]>(() => this.teams().flatMap((team) => team.roles.map((role) => ({ team, role }))));
  private readonly byId = computed(() => new Map(this.users().map((u) => [u.id, u])));
  /** Active people who lead nothing and are in no role. */
  readonly unplaced = computed(() => {
    const placed = new Set<number | null>(this.teams().flatMap((t) => [t.leader_id, ...t.roles.flatMap((r) => [r.lead_id, ...r.member_ids])]));
    return this.active().filter((u) => !placed.has(u.id));
  });
  /** How many people hold each job title, whatever their status: a title that is held cannot be deleted. */
  readonly holders = computed(() => {
    const counts = new Map<number, number>();
    for (const { job_title_id: id } of this.users()) if (id != null) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  });

  async load(): Promise<void> {
    try {
      const [org, users] = await Promise.all([this.org.load(), firstValueFrom(this.api.get<User[]>('/users'))]);
      this.teams.set(org.teams);
      this.titles.set(org.titles);
      this.users.set(users);
      this.loaded.set(true);
    } catch {
      this.error.set('Could not load the teams.');
    }
  }

  name(id: number): string {
    return this.byId().get(id)?.full_name ?? `Person ${id}`;
  }

  /** Those who can hold a seat, and whoever holds this one now although no longer active. */
  candidates(held: number | null): User[] {
    const now = held === null ? undefined : this.byId().get(held);
    return now && now.status !== 'active' ? [now, ...this.active()] : this.active();
  }

  /** Makes a change and reads the result; a refusal is thrown on, for the dialog that asked. */
  async change(act: () => Promise<unknown>): Promise<void> {
    this.error.set('');
    await act();
    await this.load();
  }

  /** The same, with a refusal shown over the tab. The server is read again, so that a control shows what is true. */
  private async attempt(act: () => Promise<unknown>, failed: string): Promise<void> {
    try {
      await this.change(act);
    } catch (err: unknown) {
      await this.load();
      this.error.set(parseErrorDetail(err) ?? failed);
    }
  }

  readonly addTeam = (name: string): Promise<void> => this.change(() => this.org.createTeam(name));
  readonly deleteTeam = (team: OrgTeam): Promise<void> => this.change(() => this.org.deleteTeam(team.id));
  readonly addRole = (team: OrgTeam, name: string): Promise<void> => this.change(() => this.org.createRole({ team_id: team.id, name }));
  readonly deleteRole = (role: OrgRole): Promise<void> => this.change(() => this.org.deleteRole(role.id));
  readonly deleteTitle = (title: JobTitle): Promise<void> => this.change(() => this.org.deleteTitle(title.id));
  readonly addTitle = (name: string): Promise<void> => this.change(() => this.org.createTitle(name));

  renameTeam(team: OrgTeam, name: string): Promise<void> {
    return this.attempt(() => this.org.updateTeam(team.id, { name }), `Could not rename ${team.name}.`);
  }
  setLeader(team: OrgTeam, id: number | null): Promise<void> {
    return this.attempt(() => this.org.updateTeam(team.id, { leader_id: id }), `Could not set the leader of ${team.name}.`);
  }
  renameRole(role: OrgRole, name: string): Promise<void> {
    return this.attempt(() => this.org.updateRole(role.id, { name }), `Could not rename ${role.name}.`);
  }
  setLead(role: OrgRole, id: number | null): Promise<void> {
    return this.attempt(() => this.org.updateRole(role.id, { lead_id: id }), `Could not set who leads ${role.name}.`);
  }
  renameTitle(title: JobTitle, name: string): Promise<void> {
    return this.attempt(() => this.org.updateTitle(title.id, { name }), `Could not rename ${title.name}.`);
  }

  async moveTitle(from: number, to: number): Promise<void> {
    const order = [...this.titles()];
    order.splice(to, 0, ...order.splice(from, 1));
    this.titles.set(order); // at once, so that the row stays where it was dropped
    await this.attempt(() => this.org.reorderTitles(order.map((t) => t.id)), 'Could not change the order.');
  }

  addMember(role: OrgRole, userId: number): Promise<void> {
    return this.attempt(() => this.setMembers(role, [...role.member_ids, userId]), `Could not add ${this.name(userId)} to ${role.name}.`);
  }
  removeMember(role: OrgRole, userId: number): Promise<void> {
    return this.attempt(() => this.setMembers(role, role.member_ids.filter((id) => id !== userId)), `Could not take ${this.name(userId)} out of ${role.name}.`);
  }

  /** Into the new role first, so that a failure never leaves the person in neither; if they cannot leave the old
   *  one, the new one is put back. */
  moveMember(from: OrgRole, to: OrgRole, userId: number): Promise<void> {
    return this.attempt(async () => {
      await this.setMembers(to, [...to.member_ids, userId]);
      try {
        await this.setMembers(from, from.member_ids.filter((id) => id !== userId));
      } catch (err: unknown) {
        await this.setMembers(to, to.member_ids);
        throw err;
      }
    }, `Could not move ${this.name(userId)} to ${to.name}.`);
  }

  /** The server refuses the whole list if one of them is no longer active, so those leave it with the next change. */
  private setMembers(role: OrgRole, ids: readonly number[]): Promise<unknown> {
    const active = new Set(this.active().map((u) => u.id));
    return this.org.setRoleMembers(role.id, ids.filter((id) => active.has(id)));
  }
}
