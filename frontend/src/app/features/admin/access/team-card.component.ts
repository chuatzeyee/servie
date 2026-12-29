import { ChangeDetectionStrategy, Component, computed, inject, input, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus } from '@ng-icons/lucide';
import { OrgProfileService } from '../../../core/org-profile.service';
import { OrgRole, OrgTeam } from '../../../core/models';
import { ADMIN_STYLES } from '../admin-ui';
import { countOf, initialsOf } from './access-model';
import { AskDialogComponent } from './ask-dialog.component';
import { InlineNameComponent } from './inline-name.component';
import { MenuItem, MoreMenuComponent } from './more-menu.component';
import { TeamsStore } from './teams.store';

/** One team: who leads it, and each of its roles with the people in it. A person's name opens what can be done with them. */
@Component({
  selector: 'app-team-card',
  standalone: true,
  imports: [NgIcon, AskDialogComponent, InlineNameComponent, MoreMenuComponent],
  providers: [provideIcons({ lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel team-card" [attr.aria-label]="team().name">
      <header class="panel-head">
        <div>
          <app-inline-name [name]="team().name" label="Team name" (renamed)="store.renameTeam(team(), $event)" />
          <p class="sub">{{ size() }}</p>
        </div>
        <div class="panel-acts">
          <button type="button" class="btn add-role" (click)="addRole()"><ng-icon name="lucidePlus" size="16" aria-hidden="true" />Add role</button>
          <app-more-menu [label]="'More for ' + team().name" [items]="[{ key: 'delete', label: 'Delete team', danger: true }]" (picked)="deleteTeam()" />
        </div>
      </header>

      <label class="seat leader">
        <span class="face" [class.vacant]="team().leader_id === null" aria-hidden="true">{{ face(team().leader_id) }}</span>
        <span class="seat-l">Leader</span>
        <select class="input leader-pick" (change)="store.setLeader(team(), id($event))">
          <option value="" [selected]="team().leader_id === null">Nobody yet</option>
          @for (u of store.candidates(team().leader_id); track u.id) {<option [value]="u.id" [selected]="u.id === team().leader_id">{{ u.full_name }}</option>}
        </select>
      </label>

      @for (role of team().roles; track role.id) {
        <div class="role" role="group" [attr.aria-label]="role.name">
          <div class="role-head">
            <app-inline-name [small]="true" [name]="role.name" label="Role name" (renamed)="store.renameRole(role, $event)" />
            <app-more-menu [label]="'More for ' + role.name" [items]="[{ key: 'delete', label: 'Delete role', danger: true }]" (picked)="deleteRole(role)" />
          </div>
          <label class="seat">
            <span class="face" [class.vacant]="role.lead_id === null" aria-hidden="true">{{ face(role.lead_id) }}</span>
            <span class="seat-l">{{ words().lead_label }}</span>
            <select class="input lead-pick" (change)="store.setLead(role, id($event))">
              <option value="" [selected]="role.lead_id === null">Nobody yet</option>
              @for (u of store.candidates(role.lead_id); track u.id) {<option [value]="u.id" [selected]="u.id === role.lead_id">{{ u.full_name }}</option>}
            </select>
          </label>
          <div class="members">
            @for (m of role.member_ids; track m) {
              <app-more-menu class="member" [person]="store.name(m)" [label]="store.name(m) + ', in ' + role.name" [items]="moves(role, m)" (picked)="move(role, m, $event)" />
            }
            @if (addable(role).length) {
              <select class="input add-member" [attr.aria-label]="'Add someone to ' + role.name" (change)="add(role, $any($event.target))">
                <option value="">Add someone</option>
                @for (u of addable(role); track u.id) {<option [value]="u.id">{{ u.full_name }}</option>}
              </select>
            }
          </div>
        </div>
      } @empty {
        <div class="empty">
          <strong>No roles in this team yet</strong>
          <p>A role is a part of the team's work, with one person who leads it and the people who do it.</p>
        </div>
      }
    </section>
    <app-ask-dialog #dialog />
  `,
  styles: [
    ADMIN_STYLES,
    `
    .panel-head { flex-wrap: nowrap; padding-bottom: var(--s2); }
    .panel-acts { flex: none; flex-wrap: nowrap; }
    .add-role { white-space: nowrap; }
    .panel-head .sub { margin-top: 0; }
    .seat { display: grid; grid-template-columns: 32px 64px minmax(0, 300px); align-items: center; gap: var(--s2) var(--s3); }
    .seat-l { color: var(--ink-2); font-size: 14px; overflow-wrap: anywhere; }
    .seat .input { height: 38px; padding-block: 0; font-size: 15px; }
    .leader { padding: 0 var(--s4) var(--s4); }
    .face { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--duty-tint); color: var(--duty); font-size: 12px; font-weight: 600; }
    .face.vacant { border: 1px dashed var(--line-field); background: none; }
    .role { display: grid; gap: var(--s2); padding: var(--s3) var(--s4) var(--s4); border-top: 1px solid var(--line); }
    .role-head { display: flex; align-items: center; justify-content: space-between; gap: var(--s2); }
    .members { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2); margin-top: var(--s1); }
    .add-member { width: 148px; height: 36px; padding-block: 0; border-style: dashed; border-radius: 999px; font-size: 14px; }
    @media (min-width: 1100px) {
      .role { grid-template-columns: minmax(0, 4fr) minmax(0, 6fr); column-gap: var(--s5); }
      .role-head { grid-column: 1 / -1; }
      .members { align-self: center; margin-top: 0; }
    }
    @media (max-width: 720px) {
      .leader { padding: 0 var(--s3) var(--s3); }
      .role { padding: var(--s3); }
      .seat { grid-template-columns: 32px 58px minmax(0, 1fr); gap: var(--s2); }
    }
    @media (max-width: 720px), (pointer: coarse) { .seat .input, .add-member { height: 44px; font-size: 16px; } .add-member { width: 166px; } }
    `,
  ],
})
export class TeamCardComponent {
  protected readonly store = inject(TeamsStore);
  protected readonly words = inject(OrgProfileService).words;
  private readonly dialog = viewChild.required<AskDialogComponent>('dialog');
  readonly team = input.required<OrgTeam>();

  protected readonly size = computed(() => {
    const team = this.team();
    const people = new Set([team.leader_id, ...team.roles.flatMap((r) => [r.lead_id, ...r.member_ids])].filter((id) => id !== null));
    if (!people.size && !team.roles.length) return 'Nobody yet';
    return `${countOf(people.size, 'person', 'people')} in ${countOf(team.roles.length, 'role')}`;
  });

  protected face(id: number | null): string {
    return id === null ? '' : initialsOf(this.store.name(id));
  }
  protected id(event: Event): number | null {
    return Number((event.target as HTMLSelectElement).value) || null;
  }
  protected addable(role: OrgRole) {
    return this.store.active().filter((u) => !role.member_ids.includes(u.id));
  }

  protected add(role: OrgRole, select: HTMLSelectElement): void {
    const id = Number(select.value);
    select.value = '';
    if (id) void this.store.addMember(role, id);
  }

  protected moves(role: OrgRole, userId: number): MenuItem[] {
    const others = this.store.seats().filter((s) => s.role.id !== role.id && !s.role.member_ids.includes(userId));
    return [
      ...others.map(({ team, role: to }) => ({ key: String(to.id), label: `Move to ${to.name}${team.id === this.team().id ? '' : `, ${team.name}`}` })),
      { key: 'remove', label: `Take out of ${role.name}`, danger: true },
    ];
  }
  protected move(role: OrgRole, userId: number, key: string): void {
    const to = this.store.seats().find((s) => String(s.role.id) === key)?.role;
    void (to ? this.store.moveMember(role, to, userId) : this.store.removeMember(role, userId));
  }

  protected addRole(): void {
    const team = this.team();
    this.dialog().ask({ title: `New role in ${team.name}`, field: { label: 'Name' }, action: 'Add role', failed: 'Could not create the role.' }, (name) => this.store.addRole(team, name));
  }
  protected deleteTeam(): void {
    const team = this.team();
    this.dialog().ask(
      { title: `Delete ${team.name}?`, body: 'Its roles have to be deleted first. This cannot be undone.', action: 'Delete', danger: true, failed: `Could not delete ${team.name}. Delete its roles first.` },
      () => this.store.deleteTeam(team),
    );
  }
  protected deleteRole(role: OrgRole): void {
    const n = role.member_ids.length;
    this.dialog().ask(
      { title: `Delete ${role.name}?`, body: `${n ? `${countOf(n, 'person leaves', 'people leave')} it, but stay in the app. ` : ''}This cannot be undone.`, action: 'Delete', danger: true, failed: `Could not delete ${role.name}.` },
      () => this.store.deleteRole(role),
    );
  }
}
