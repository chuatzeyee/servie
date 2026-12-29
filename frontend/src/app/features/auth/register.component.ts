import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../core/auth.service';
import { OrgBannerComponent } from '../../core/org-banner.component';
import { OrgProfileService } from '../../core/org-profile.service';
import { GateMarkComponent } from './gate-mark.component';
import { GATE_STYLES } from './gate-styles';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [FormsModule, RouterLink, GateMarkComponent, OrgBannerComponent],
  template: `
    <app-org-banner />
    <div class="gate">
      <div class="gate-card card enter">
        @if (done()) {
          <div class="done">
            <app-gate-mark />
            <h1>Request submitted</h1>
            <p>
              Your account is pending approval by {{ org.profile().approver }}. You will be able to sign in
              once it is approved.
            </p>
            <a class="btn btn-primary" routerLink="/login">Back to sign in</a>
          </div>
        } @else {
          <div class="gate-head">
            <app-gate-mark />
            <h1>Request an account</h1>
            <p>{{ whoCanRegister() }}Admin approval required.</p>
          </div>

          <form (ngSubmit)="submit()">
            <div class="fg" style="--i: 0">
              <label class="field" for="name">Full name</label>
              <input id="name" class="input" name="name" [(ngModel)]="fullName" autocomplete="name" autocapitalize="words" required />
            </div>
            <div class="fg" style="--i: 1">
              <label class="field" for="title">{{ org.profile().title_label }}</label>
              <input id="title" class="input" name="title" [(ngModel)]="title" placeholder="e.g. Engineer, {{ org.profile().short_name }}" />
            </div>
            <div class="fg" style="--i: 2">
              <label class="field" for="email">{{ org.profile().email_label }}</label>
              <input id="email" class="input" type="email" name="email" [(ngModel)]="email" [placeholder]="org.emailPlaceholder()" autocomplete="email" autocapitalize="off" spellcheck="false" required />
            </div>
            <div class="fg" style="--i: 3">
              <label class="field" for="password">Password (min 10 characters)</label>
              <input id="password" class="input" type="password" name="password" [(ngModel)]="password" minlength="10" autocomplete="new-password" required />
            </div>

            @if (error()) {
              <div class="error enter" role="alert">{{ error() }}</div>
            }

            <button class="btn btn-lg btn-primary wide-btn" type="submit" [disabled]="busy()">
              {{ busy() ? 'Submitting' : 'Request account' }}
            </button>
          </form>

          <p class="gate-alt">Already approved? <a routerLink="/login">Sign in</a></p>
        }
      </div>
    </div>
  `,
  styles: [GATE_STYLES],
})
export class RegisterComponent {
  private auth = inject(AuthService);
  protected readonly org = inject(OrgProfileService);
  protected readonly whoCanRegister = computed(() => {
    const domains = this.org.profile().email_domains.map((d) => `@${d}`);
    const last = domains.pop();
    if (!last) return '';
    return `Restricted to ${domains.length ? `${domains.join(', ')} and ` : ''}${last} addresses. `;
  });

  fullName = '';
  title = '';
  email = '';
  password = '';
  busy = signal(false);
  error = signal('');
  done = signal(false);

  async submit(): Promise<void> {
    if (!this.email || !this.password || !this.fullName) {
      this.error.set(`Please fill in your full name, ${this.org.profile().email_label} and a password.`);
      return;
    }
    if (this.password.length < 10) {
      this.error.set('Password must be at least 10 characters.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.register({
        email: this.email,
        password: this.password,
        full_name: this.fullName,
        title: this.title,
      });
      this.done.set(true);
    } catch (e: unknown) {
      const detail =
        e instanceof HttpErrorResponse
          ? typeof e.error?.detail === 'string'
            ? e.error.detail
            : 'Check your details and try again'
          : 'Request failed';
      this.error.set(detail);
    } finally {
      this.busy.set(false);
    }
  }
}
