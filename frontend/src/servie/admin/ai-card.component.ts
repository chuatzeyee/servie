import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { parseErrorDetail } from '@app/features/admin/admin-error.util';
import { ADMIN_STYLES } from '@app/features/admin/admin-ui';
import { SECTION_STYLES } from '@app/features/admin/settings-styles';
import { AiState, HostedService } from './hosted.service';

/** Admin, Settings: turning the AI service on or off, beside the notice that says what is sent and to whom. */
@Component({
  selector: 'servie-ai-card',
  host: { id: 'set-ai' },
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel">
      <header class="panel-head">
        <div><h2 tabindex="-1">AI</h2><p class="sub">When it's on, AI answers questions in IT help and sums up tickets for your whole organisation. Everything else works without it.</p></div>
      </header>
      @if (error()) {<div class="admin-error" role="alert">{{ error() }}</div>}
      @if (state(); as s) {
        @if (s.available || s.on) {
          <div class="state">
            <span class="is" [class.on]="s.on"><i aria-hidden="true"></i><span>{{ s.on ? 'On' : 'Off' }}@if (s.on) {<span class="hint">, {{ s.calls }} of {{ s.calls_per_day }} answers used today</span>}</span></span>
            <button type="button" class="btn" [class.btn-primary]="!s.on" [disabled]="busy()" (click)="turn(s)">{{ s.on ? 'Turn off' : 'Agree and turn on' }}</button>
          </div>
          <div class="notice">
            <p>When AI is on, Servie sends this text to {{ s.notice.provider }}, {{ s.notice.place }}:</p>
            <ul>
              @for (item of s.notice.sent; track item) {<li>{{ item }}</li>}
            </ul>
            <p>{{ s.notice.removed }}</p>
            <p>{{ s.notice.kept }}
              <a [href]="s.notice.terms" target="_blank" rel="noopener noreferrer">{{ s.notice.provider }}'s terms</a>,
              <a [href]="s.notice.data" target="_blank" rel="noopener noreferrer">what it says about your data</a></p>
          </div>
        } @else {
          <div class="notice"><p>AI isn't available at the moment.</p></div>
        }
      } @else if (absent()) {
        <div class="notice"><p>AI isn't available yet.</p></div>
      }
    </section>
  `,
  styles: [
    ADMIN_STYLES,
    SECTION_STYLES,
    `
      .state { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--s2) var(--s4); padding: var(--s3) var(--s4); border-top: 1px solid var(--line-soft); }
      .is { display: flex; align-items: center; gap: 10px; color: var(--ink); font-weight: 600; font-size: 16px; }
      .is i { flex: none; width: 10px; height: 10px; border: 2px solid var(--ink-3); border-radius: 50%; }
      .is.on i { border-color: var(--ok); background: var(--ok); }
      .hint { color: var(--ink-3); font-weight: 400; }
      .notice { display: grid; gap: var(--s3); padding: var(--s3) var(--s4) var(--s4); border-top: 1px solid var(--line-soft); color: var(--ink-2); font-size: 14.5px; line-height: 1.55; }
      p { margin: 0; max-width: 72ch; }
      .sub { margin-top: 3px; }
      ul { display: grid; gap: 5px; max-width: 72ch; margin: 0; padding-left: 1.2em; }
      @media (max-width: 720px) { .state, .notice { padding-inline: var(--s3); } }
      @media (pointer: coarse) { .btn { min-height: 44px; } }
    `,
  ],
})
export class AiCardComponent implements OnInit {
  private readonly hosted = inject(HostedService);
  protected readonly state = signal<AiState | null>(null);
  protected readonly absent = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  async ngOnInit(): Promise<void> {
    try {
      this.state.set(await this.hosted.ai());
    } catch {
      this.absent.set(true);
    }
  }

  protected async turn({ on, notice }: AiState): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      this.state.set(await this.hosted.setAi(!on, notice.version));
    } catch (error) {
      this.error.set(parseErrorDetail(error) ?? 'Could not change this. Try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
