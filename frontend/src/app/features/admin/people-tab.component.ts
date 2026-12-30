import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { HOSTED } from '../../core/edition';
import { User } from '../../core/models';
import { SEG_STYLES } from '../shared/page-styles';
import { DrawerComponent } from '../tickets/ui/drawer.component';
import { ADMIN_STYLES } from './admin-ui';
import { AddPeopleComponent } from './optional.cards';
import { DirectoryComponent } from './people/directory.component';
import { InviteLinkComponent } from './people/invite-link.component';
import { PendingCardComponent } from './people/pending-card.component';
import { PeopleStore } from './people/people.store';
import { PersonPanelComponent } from './people/person-panel.component';
import { StudioFeedComponent } from './studio-feed.component';

/** People: who waits for approval, the directory of everybody else, and what they have been doing. */
@Component({
  selector: 'app-people-tab',
  standalone: true,
  imports: [AddPeopleComponent, DirectoryComponent, DrawerComponent, InviteLinkComponent, PendingCardComponent, PersonPanelComponent, StudioFeedComponent],
  providers: [PeopleStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.tempPassword(); as temp) {
      <section #temporary class="card panel temp" tabindex="-1" aria-labelledby="temp-title">
        <header class="panel-head"><div>
          <h2 id="temp-title">Temporary password for {{ temp.name }}</h2>
          <p class="sub">Share it securely. It is shown only once. They can change it afterwards from the account menu.</p>
        </div></header>
        <div class="panel-body">
          <code class="mono">{{ temp.password }}</code>
          <button type="button" class="btn btn-primary" (click)="copy(temp.password)">{{ copied() ? 'Copied' : 'Copy' }}</button>
          <button type="button" class="btn btn-ghost" (click)="store.tempPassword.set(null)">Dismiss</button>
        </div>
      </section>
    }

    @if (view() === 'people' && store.pending().length) {<app-pending-card />}

    @if (view() === 'people' && startsAlone()) {
      <section class="card panel">
        <header class="panel-head"><div>
          <h2>Add your teammates</h2>
          <p class="sub">{{ store.users().length > 1 ? 'Add as many as you like.' : "You're the only one here so far." }}</p>
        </div></header>
        <div class="panel-body first"><app-add-people (added)="store.reload()" /></div>
      </section>
    }

    <section class="card panel main">
      <header class="panel-head">
        <div>
          <h2>{{ view() === 'people' ? 'Directory' : 'Activity' }}</h2>
          <p class="sub">{{ view() === 'people' ? 'Everyone who has an account here.' : 'What your team has been doing, newest first.' }}</p>
        </div>
        <div class="seg" role="group" aria-label="Show">
          <button type="button" [class.on]="view() === 'people'" [attr.aria-pressed]="view() === 'people'" (click)="view.set('people')">People</button>
          <button type="button" [class.on]="view() === 'activity'" [attr.aria-pressed]="view() === 'activity'" (click)="view.set('activity')">Activity</button>
        </div>
      </header>
      @if (view() === 'people') {
        <app-directory [canAdd]="!startsAlone()" (add)="adding.set(true)" (edit)="edit($event)" />
      } @else {
        <app-studio-feed />
      }
    </section>

    <tk-drawer [open]="adding()" title="Add teammates" [width]="520" (closed)="adding.set(false)">
      @if (hosted) {<app-add-people (added)="store.reload()" />} @else {<app-invite-link />}
    </tk-drawer>
    <app-person-panel [user]="person()" [open]="editing()" (closed)="editing.set(false)" />

    <div class="notices" aria-live="polite">
      @if (store.notice(); as notice) {<p class="notice" [class.bad]="notice.bad">{{ notice.text }}</p>}
    </div>
  `,
  styles: [ADMIN_STYLES, SEG_STYLES, `
    .temp { border-color: var(--duty); }
    .temp .panel-body { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s2); }
    .temp code { padding: 8px 14px; border: 1px solid var(--line-strong); border-radius: var(--r2); background: var(--well); font-size: 16px; overflow-wrap: anywhere; user-select: all; }
    .first { max-width: 640px; }
    @media (max-width: 720px) {
      .main .panel-head { align-items: center; padding-bottom: var(--s3); }
      .main .panel-head > div:first-child { flex-basis: 0; }
      .main .sub { display: none; }
    }
    .notice {
      position: fixed; left: 50%; bottom: calc(var(--s5) + var(--foot, 0px)); z-index: var(--z-toast); translate: -50% 0; width: max-content; max-width: min(520px, calc(100vw - 28px));
      margin: 0; padding: 12px 18px; border: 1px solid var(--line-strong); border-radius: var(--r2); background: var(--raise); color: var(--ink);
      font-size: 14.5px; line-height: 1.45; box-shadow: 0 14px 36px -12px rgba(0, 0, 0, 0.5);
    }
    .notice.bad { border-color: var(--danger); color: var(--danger); }
    @media (max-width: 1000px) { .notice { --foot: var(--above-nav); bottom: calc(var(--s3) + var(--foot)); } }
  `],
})
export class PeopleTabComponent implements OnInit {
  protected readonly store = inject(PeopleStore);
  protected readonly hosted = HOSTED;
  protected readonly view = signal<'people' | 'activity'>('people');
  protected readonly adding = signal(false);
  protected readonly editing = signal(false);
  /** Stays after the panel is closed, which shows it while it slides out. */
  protected readonly person = signal<User | null>(null);
  protected readonly copied = signal(false);
  private readonly temporary = viewChild<ElementRef<HTMLElement>>('temporary');

  /** Servie, for whoever has just registered: the form stands on the page, and stays there after the first is added. */
  private readonly aloneAtFirst = signal<boolean | null>(null);
  protected readonly startsAlone = computed(() => HOSTED && this.aloneAtFirst() === true);

  constructor() {
    effect(() => {
      if (this.store.loaded() && this.aloneAtFirst() === null) this.aloneAtFirst.set(this.store.users().length <= 1);
    }, { allowSignalWrites: true });
    // it comes above a list that may be scrolled far down, and is shown only once
    effect(() => {
      const card = this.temporary()?.nativeElement;
      card?.scrollIntoView({ block: 'center' });
      card?.focus({ preventScroll: true });
    });
  }

  ngOnInit(): void {
    this.store.load();
  }

  protected edit(u: User): void {
    this.person.set(u);
    this.editing.set(true);
  }

  protected copy(password: string): void {
    navigator.clipboard?.writeText(password).then(() => {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    }, () => this.store.say('Could not copy it. Select the password and copy it yourself.', true));
  }
}
