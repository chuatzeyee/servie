import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../core/auth.service';
import { OrgBannerComponent } from '../../core/org-banner.component';
import { OrgProfileService } from '../../core/org-profile.service';
import { GateMarkComponent } from './gate-mark.component';
import { GATE_STYLES } from './gate-styles';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule, GateMarkComponent, OrgBannerComponent],
  template: `
    <app-org-banner />
    <div class="gate">
      <div class="gate-card card enter">
        <div class="gate-head">
          <app-gate-mark />
          <h1>Sign in</h1>
        </div>

        <form (ngSubmit)="submit()">
          <div class="fg" style="--i: 0">
            <label class="field" for="email">{{ org.profile().email_label }}</label>
            <input id="email" class="input" type="email" name="email" [(ngModel)]="email" [placeholder]="org.emailPlaceholder()" autocomplete="username" autocapitalize="off" spellcheck="false" required />
          </div>
          <div class="fg" style="--i: 1">
            <label class="field" for="password">Password</label>
            <input id="password" class="input" type="password" name="password" [(ngModel)]="password" autocomplete="current-password" required />
          </div>

          @if (error()) {
            <div class="error enter" role="alert">{{ error() }}</div>
          }

          <button class="btn btn-lg btn-primary wide-btn" type="submit" [disabled]="busy()">
            {{ busy() ? 'Signing in' : 'Sign in' }}
          </button>
        </form>
      </div>
    </div>
  `,
  styles: [GATE_STYLES],
})
export class LoginComponent {
  private auth = inject(AuthService);
  private router = inject(Router);
  protected readonly org = inject(OrgProfileService);

  email = '';
  password = '';
  busy = signal(false);
  error = signal('');

  async submit(): Promise<void> {
    if (!this.email || !this.password) {
      this.error.set('Please enter your email and password.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.login(this.email, this.password);
      this.router.navigate(['/dashboard']);
    } catch (e: unknown) {
      // FastAPI 422 returns detail as an array of objects: only show strings.
      const detail =
        e instanceof HttpErrorResponse && typeof e.error?.detail === 'string'
          ? e.error.detail
          : 'Sign in failed. Check your email and password';
      this.error.set(detail);
    } finally {
      this.busy.set(false);
    }
  }
}
