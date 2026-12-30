import { ChangeDetectionStrategy, Component, OnInit, computed, inject, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideNetwork, lucidePlus } from '@ng-icons/lucide';
import { SkeletonComponent } from '../shared/skeleton.component';
import { AskDialogComponent } from './access/ask-dialog.component';
import { LEAD_STYLES } from './access/choice.styles';
import { MenuItem, MoreMenuComponent } from './access/more-menu.component';
import { TeamCardComponent } from './access/team-card.component';
import { TeamsStore } from './access/teams.store';
import { TitlesCardComponent } from './access/titles-card.component';
import { ADMIN_STYLES } from './admin-ui';

/** Teams & Roles: a card for each team, the people who are in none, and the job titles. */
@Component({
  selector: 'app-teams-tab',
  standalone: true,
  imports: [NgIcon, AskDialogComponent, MoreMenuComponent, SkeletonComponent, TeamCardComponent, TitlesCardComponent],
  providers: [TeamsStore, provideIcons({ lucideNetwork, lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.error()) {
      <p class="admin-error" role="alert">{{ store.error() }} @if (!store.loaded()) {<button type="button" class="btn btn-sm" (click)="retry()">Try again</button>}</p>
    } @else if (!store.loaded()) {
      <app-skeleton [count]="3" [height]="120" />
    }
    @if (store.loaded()) {
      @if (store.teams().length) {
        <div class="lead">
          <div>
            <h2>Teams</h2>
            <p class="sub">Press a name to move someone. A profile can limit people to their own team's work.</p>
          </div>
          <button type="button" class="btn add-team" (click)="addTeam()"><ng-icon name="lucidePlus" size="16" aria-hidden="true" />Add team</button>
        </div>
        @for (team of store.teams(); track team.id) {<app-team-card [team]="team" />}
        @if (store.unplaced().length && places().length) {
          <section class="card panel" aria-labelledby="unplaced-title">
            <header class="panel-head"><div>
              <h2 id="unplaced-title">Not in a team</h2>
              <p class="sub">Press a name to give someone a role.</p>
            </div></header>
            <div class="panel-body people">
              @for (u of store.unplaced(); track u.id) {
                <app-more-menu class="unplaced" [person]="u.full_name" [label]="u.full_name + ', not in a team'" [items]="places()" (picked)="put(u.id, $event)" />
              }
            </div>
          </section>
        }
      } @else {
        <section class="card panel"><div class="empty">
          <ng-icon name="lucideNetwork" size="26" aria-hidden="true" />
          <strong>No teams yet</strong>
          <p>Put your teammates into teams and roles. A profile can then limit them to their own team's work.</p>
          <button type="button" class="btn btn-primary add-team" (click)="addTeam()">Add the first team</button>
        </div></section>
      }
      <app-titles-card />
    }
    <app-ask-dialog #dialog />
  `,
  styles: [ADMIN_STYLES, LEAD_STYLES, `
    .admin-error { margin-inline: 0; }
    .panel > .empty { border-top: 0; }
    .people { display: flex; flex-wrap: wrap; gap: var(--s2); }
  `],
})
export class TeamsTabComponent implements OnInit {
  protected readonly store = inject(TeamsStore);
  private readonly dialog = viewChild.required<AskDialogComponent>('dialog');
  protected readonly places = computed<MenuItem[]>(() => this.store.seats().map(({ team, role }) => ({ key: String(role.id), label: `Add to ${role.name}, ${team.name}` })));

  ngOnInit(): void {
    void this.store.load();
  }

  protected retry(): void {
    this.store.error.set('');
    void this.store.load();
  }

  protected addTeam(): void {
    this.dialog().ask({ title: 'New team', field: { label: 'Name' }, action: 'Add team', failed: 'Could not create the team.' }, this.store.addTeam);
  }

  protected put(userId: number, roleId: string): void {
    const role = this.store.seats().find((s) => String(s.role.id) === roleId)?.role;
    if (role) void this.store.addMember(role, userId);
  }
}
