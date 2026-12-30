import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '@app/core/auth.service';
import { OrgProfileService } from '@app/core/org-profile.service';
import { AccountStore } from '../session/account.store';
import { SignInOptions } from '../session/auth-server';
import { keeper } from '../session/keeper';
import { here } from '../session/place';
import { FrameComponent } from './frame.component';
import { GoogleButtonComponent } from './google-button.component';
import { OUTER_STYLES } from './outer.styles';
import { RefusalComponent } from './refusal.component';

/** The door of an organisation (its /login): signing in with Google, or why nobody is let in. */
@Component({
  selector: 'servie-entry',
  standalone: true,
  imports: [FrameComponent, GoogleButtonComponent, RefusalComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <servie-frame [signedIn]="kind() !== 'signed-out'" (signOut)="auth.logout()">
      @if (auth.refusal(); as refusal) {
        @if (refusal.kind === 'signed-out') {
          <section class="card stack">
            <h1>Sign in to {{ name() }}</h1>
            @if (notice === 'not-finished') {<p class="problem" role="alert">Signing in with Google didn't finish. Try again.</p>}
            @if (notice === 'unreachable') {<p class="problem" role="alert">The sign-in service didn't answer. Try again in a moment.</p>}
            <p>Use the Google account with the email address your organisation added.</p>
            <button servieGoogle [disabled]="leaving()" (click)="signIn()">Continue with Google</button>
            @if (known()) {
              <p class="quiet">Only here to ask for help? <a routerLink="/request">Send a request</a> without an account.</p>
            }
          </section>
        } @else {
          <servie-refusal [refusal]="refusal" [email]="account.account()?.email ?? null" [busy]="busy()"
            (again)="again()" (otherAccount)="signIn({ chooseAccount: true })" />
        }
      } @else {
        <p role="status">Opening</p>
      }
    </servie-frame>
  `,
  styles: OUTER_STYLES,
})
export class EntryPage {
  protected readonly auth = inject(AuthService);
  protected readonly account = inject(AccountStore);
  private readonly org = inject(OrgProfileService);
  protected readonly notice = keeper().takeNotice();
  protected readonly busy = signal(false);
  protected readonly leaving = signal(false);
  protected readonly kind = computed(() => this.auth.refusal()?.kind ?? 'none');
  /** The organisation's name is open to anybody at its address; without an answer, the address itself. */
  protected readonly known = computed(() => this.org.profile() && this.org.known);
  protected readonly name = computed(() => (this.known() ? this.org.profile().name : here().address));

  constructor() {
    effect(() => {
      if (this.auth.user()) this.auth.goOn();
      else if (this.kind() === 'not-added') void this.account.load();
    }, { allowSignalWrites: true });
  }

  protected signIn(options?: SignInOptions): void {
    this.leaving.set(true);
    void this.auth.signIn(options);
  }

  protected async again(): Promise<void> {
    this.busy.set(true);
    await this.auth.tryAgain();
    this.busy.set(false);
  }
}
