import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccountStore } from '../session/account.store';
import { keeper } from '../session/keeper';
import { pageHash } from '../session/place';
import { FrameComponent } from './frame.component';
import { OUTER_STYLES } from './outer.styles';
import { RefusalComponent } from './refusal.component';

/** After signing in: which organisation, registering one, and what to do for somebody who has been added to none. */
@Component({
  selector: 'servie-organisations',
  standalone: true,
  imports: [FrameComponent, RefusalComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <servie-frame [signedIn]="true" (signOut)="signOut()">
      @if (store.account(); as account) {
        @if (account.organisations.length) {
          <h1>Your organisations</h1>
          <ul class="card">
            @for (org of account.organisations; track org.address) {
              <li>
                <a class="row" [href]="hash('/', org.address)">
                  <span class="names"><span class="strong">{{ org.name }}</span><span class="mono">{{ org.address }}</span>@if (!org.joined) {<span class="quiet">You have been added</span>}</span>
                  <span class="go">{{ org.joined ? 'Open' : 'Join' }}</span>
                </a>
              </li>
            }
          </ul>
        } @else {
          <section class="card stack">
            <h1>You are not in an organisation yet</h1>
            @if (account.email) {
              <p>You're signed in as <span class="strong">{{ account.email }}</span>. Ask an administrator in your organisation to add this
                email address in Admin, under People. Then try again.</p>
            } @else {
              <p>Google hasn't verified this account's email address, so you can't be added with it. Verify it with Google, or use another account.</p>
            }
            <div class="acts">
              <button type="button" class="btn btn-lg btn-primary" [disabled]="busy()" (click)="load()">{{ busy() ? 'Trying' : 'Try again' }}</button>
              <button type="button" class="btn btn-lg" (click)="otherAccount()">Use another account</button>
            </div>
          </section>
        }
        <section class="more stack">
          <h2>Register an organisation</h2>
          @if (account.may_register) {
            <p>You become its administrator and can add your teammates.</p>
            <a class="btn" routerLink="/register">Register</a>
          } @else {
            <p>{{ byInvitation() ? 'For now, you need an invitation to register.' : account.why_not + '.' }} <a routerLink="/register">More about this</a></p>
          }
        </section>
      } @else if (store.refusal()) {
        <servie-refusal [refusal]="store.refusal()!" [busy]="busy()" [inside]="false" (again)="load()" />
      } @else {
        <p role="status">Loading your organisations</p>
      }
    </servie-frame>
  `,
  styles: [
    OUTER_STYLES,
    `
      ul.card { margin: 0; padding: 0; list-style: none; overflow: hidden; }
      li + li { border-top: 1px solid var(--line); }
      .row { display: flex; align-items: center; gap: var(--s3); min-height: 72px; padding: 12px var(--s4); color: var(--ink); transition: background-color var(--dur-1) var(--ease-out); }
      .row:focus-visible { outline-offset: -3px; border-radius: var(--r3); }
      @media (hover: hover) { .row:hover { background: var(--raise); } }
      .names { flex: 1; display: grid; min-width: 0; line-height: 1.4; }
      .names .strong { font-size: 18px; }
      .names .mono { color: var(--ink-3); font-size: 14.5px; overflow-wrap: anywhere; }
      .go { color: var(--duty); font-weight: 600; font-size: 16px; }
      .more { padding-top: var(--s4); }
    `,
  ],
})
export class OrganisationsPage {
  protected readonly store = inject(AccountStore);
  private readonly router = inject(Router);
  private readonly session = keeper();
  protected readonly busy = signal(false);
  protected readonly hash = pageHash;

  constructor() {
    void this.load();
    effect(() => {
      if (this.store.refusal()?.kind === 'signed-out') this.signedOut();
    });
  }

  protected byInvitation = (): boolean => /^Only listed addresses/.test(this.store.account()?.why_not ?? '');

  protected async load(): Promise<void> {
    this.busy.set(true);
    await this.store.load();
    this.busy.set(false);
  }

  protected otherAccount(): void {
    void this.session.begin({ address: null, path: '/organisations' }, { chooseAccount: true });
  }

  protected signOut(): void {
    void this.session.signOut();
    void this.router.navigateByUrl('/');
  }

  private signedOut(): void {
    this.session.forget();
    void this.router.navigate(['/'], { queryParams: { next: '/organisations' } });
  }
}
