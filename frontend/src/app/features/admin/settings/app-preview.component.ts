import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { OrgLogoComponent } from '../../../core/org-logo.component';
import { OrgProfileService } from '../../../core/org-profile.service';
import { WordmarkComponent } from '../../../layout/wordmark.component';
import { SettingsDraft } from './settings-draft';

/** How the names, the banner and the logo look in the app, as they are typed: a small picture of two of its pages. */
@Component({
  selector: 'app-preview',
  standalone: true,
  imports: [OrgLogoComponent, WordmarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <figure>
      <div class="screen" role="img" [attr.aria-label]="'The app: ' + team() + ' Ticket Analyser' + (banner() ? ', under the banner ' + banner() : '')">
        @if (banner()) {<div class="banner">{{ banner() }}</div>}
        <div class="app">
          <div class="side"><div class="mark"><app-wordmark /></div><i></i><i class="on"></i><i></i><i></i></div>
          <div class="page"><strong>{{ team() }} Ticket Analyser</strong><i></i><div class="tiles"><b></b><b></b></div></div>
        </div>
      </div>
      <figcaption>In the app</figcaption>
    </figure>
    <figure>
      <div class="screen" role="img" [attr.aria-label]="'The request form: ' + request()">
        @if (banner()) {<div class="banner">{{ banner() }}</div>}
        <div class="form">
          <app-org-logo />
          <strong>Send an IT request</strong>
          <p>{{ request() }}</p>
          <i class="box"></i><i class="box"></i>
        </div>
      </div>
      <figcaption>On the request form</figcaption>
    </figure>
  `,
  styles: `
    :host { display: grid; grid-template-columns: 7fr 5fr; gap: var(--s4); padding: var(--s4); border-top: 1px solid var(--line-soft); --logo-h: 18px; --brand-size: 17px; }
    figure { display: flex; flex-direction: column; gap: 8px; min-width: 0; margin: 0; }
    figcaption { color: var(--ink-3); font-size: 14px; }
    .screen { flex: 1; display: flex; flex-direction: column; min-height: 176px; overflow: hidden; border: 1px solid var(--line-strong); border-radius: var(--r2); background: var(--void); }
    .banner { padding: 3px var(--s2); border-bottom: 1px solid var(--line); background: var(--well); color: var(--ink-2); font: 600 11px/1.5 var(--font-mono); letter-spacing: 0.06em; text-align: center; overflow-wrap: anywhere; }
    .app { flex: 1; display: grid; grid-template-columns: minmax(96px, 34%) minmax(0, 1fr); }
    .side { padding: 12px 10px; border-right: 1px solid var(--line); }
    .mark { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 14px; font: 700 13px var(--font-mono); }
    i { display: block; height: 7px; margin-top: 9px; border-radius: 4px; background: var(--line-strong); }
    .side i:nth-of-type(odd) { width: 62%; } .side i { width: 78%; }
    .side i.on { background: var(--duty); }
    .page { min-width: 0; padding: 14px; }
    strong { display: block; color: var(--ink); font-size: 15px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
    .page > i { width: 45%; }
    .tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 14px; }
    .tiles b { height: 58px; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); }
    .form { flex: 1; padding: 14px; }
    .form strong:not(:first-child) { margin-top: 8px; }
    .form p { margin: 4px 0 12px; color: var(--ink-2); font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; }
    .form .box { height: 18px; border: 1px solid var(--line-strong); background: var(--well); }
    @media (max-width: 720px) { :host { grid-template-columns: minmax(0, 1fr); padding: var(--s3); } .screen { min-height: 0; } }
  `,
})
export class AppPreviewComponent {
  private readonly draft = inject(SettingsDraft);
  private readonly org = inject(OrgProfileService);
  protected readonly team = computed(() => this.draft.shown().short_name.trim());
  protected readonly banner = computed(() => this.draft.shown().banner.trim());
  /** As features/requests/request-form.component.ts words it. */
  protected readonly request = computed(() => {
    const division = this.draft.shown().division.trim();
    const audience = this.org.profile().request_audience;
    return `${division ? `For ${division} ${audience}. ` : ''}You don't need an account. The ${this.team()} team looks at every request.`;
  });
}
