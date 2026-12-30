import { Component, ElementRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { ApiService } from '../../core/api.service';
import { OrgBannerComponent } from '../../core/org-banner.component';
import { OrgProfileService } from '../../core/org-profile.service';
import { GateMarkComponent } from '../auth/gate-mark.component';
import { GATE_STYLES } from '../auth/gate-styles';

@Component({
  selector: 'app-request-form',
  standalone: true,
  imports: [FormsModule, RouterLink, GateMarkComponent, OrgBannerComponent],
  template: `
    <app-org-banner />
    <div class="gate">
      <div class="gate-card wide card enter">
        @if (done()) {
          <div class="done">
            <app-gate-mark />
            <h1>Request received</h1>
            <p>
              The {{ org.profile().short_name }} team has your request and will get back to you at <strong>{{ email }}</strong>.
            </p>
            <button class="btn btn-primary" (click)="reset()">Send another request</button>
          </div>
        } @else {
          <div class="gate-head">
            <app-gate-mark />
            <h1>Send an IT request</h1>
            <p>
              @if (org.profile().division; as division) {For {{ division }} {{ org.profile().request_audience }}. }You don't need an account. The {{ org.profile().short_name }} team
              looks at every request.
            </p>
          </div>

          <form (ngSubmit)="submit()">
            <div class="fg" style="--i: 0">
              <label class="field" for="name">Your name</label>
              <input id="name" class="input" name="name" [(ngModel)]="name" autocomplete="name" autocapitalize="words" required />
            </div>
            <div class="fg" style="--i: 1">
              <label class="field" for="email">Your email</label>
              <input id="email" class="input" type="email" name="email" [(ngModel)]="email" [placeholder]="org.emailPlaceholder()" autocomplete="email" autocapitalize="off" spellcheck="false" required />
            </div>
            <div class="fg" style="--i: 2">
              <label class="field" for="loc">Building and room (optional)</label>
              <input id="loc" class="input" name="loc" [(ngModel)]="location" [placeholder]="'e.g. ' + org.profile().example_location" />
            </div>
            <div class="fg" style="--i: 3">
              <label class="field" for="summary">What do you need?</label>
              <input id="summary" class="input" name="summary" [(ngModel)]="summary" [placeholder]="'e.g. ' + org.profile().example_request" required />
            </div>
            <div class="fg" style="--i: 4">
              <label class="field" for="detail">Details (optional)</label>
              <textarea id="detail" class="input" rows="4" name="detail" [(ngModel)]="detail" placeholder="Anything that helps, such as a deadline, an asset number or a project name"></textarea>
            </div>

            @if (error()) {
              <div class="error enter" role="alert">{{ error() }}</div>
            }

            <button class="btn btn-lg btn-primary wide-btn" type="submit" [disabled]="busy()">
              {{ busy() ? 'Sending' : 'Send request' }}
            </button>
          </form>

          <p class="gate-alt">{{ org.profile().short_name }} team member? <a routerLink="/login">Sign in</a></p>
        }
      </div>
    </div>
  `,
  styles: [GATE_STYLES],
})
export class RequestFormComponent {
  private api = inject(ApiService);
  protected readonly org = inject(OrgProfileService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  name = '';
  email = '';
  location = '';
  summary = '';
  detail = '';
  busy = signal(false);
  error = signal('');
  done = signal(false);

  async submit(): Promise<void> {
    if (!this.name || !this.email || !this.summary) {
      this.error.set('Add your name, your email and what you need.');
      this.focusFirstEmpty();
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      await new Promise<void>((resolve, reject) =>
        this.api
          .post('/intake', {
            requester_name: this.name,
            requester_email: this.email,
            location: this.location,
            summary: this.summary,
            detail: this.detail,
          })
          .subscribe({ next: () => resolve(), error: (e) => reject(e) }),
      );
      this.done.set(true);
    } catch (e: unknown) {
      const detail =
        e instanceof HttpErrorResponse && typeof e.error?.detail === 'string'
          ? e.error.detail
          : "Your request wasn't sent. Check your details and try again.";
      this.error.set(detail);
    } finally {
      this.busy.set(false);
    }
  }

  private focusFirstEmpty(): void {
    // The form can be taller than a phone viewport: bring the first empty
    // required field back into view so the user sees what is missing.
    const id = !this.name ? 'name' : !this.email ? 'email' : 'summary';
    const el = this.host.nativeElement.querySelector<HTMLInputElement>(`#${id}`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el?.focus({ preventScroll: true });
  }

  reset(): void {
    this.summary = '';
    this.detail = '';
    this.done.set(false);
  }
}
