import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { ThemeService } from '@app/core/theme.service';
import { SOURCE_CODE } from '../legal/operator';
import { keeper } from '../session/keeper';
import { BellComponent } from '../front/bell.component';
import { FrameComponent } from './frame.component';
import { GoogleButtonComponent } from './google-button.component';
import { OUTER_STYLES } from './outer.styles';

/** What Servie keeps, each with a few rows as the app shows them. Every row is made up. */
const PARTS = [
  { name: 'Tickets', text: 'Import a file from your ticket system to see what came in, what it was about and how long it took.',
    rows: [['Authenticator or MFA', '4', ''], ['VPN or remote access', '3', ''], ['Email', '2', '']] },
  { name: 'Tasks', text: 'Plan your team\'s work on a board, a timeline or a table, and see who has too much to do.',
    rows: [['Meeting room Wi-Fi', 'Blocked', 'late'], ['Laptop refresh', 'In progress', ''], ['New joiner guide', 'Done', 'well']] },
  { name: 'Assets', text: 'Keep track of equipment, keys and loans, and do the stocktake with your phone.',
    rows: [['Projector 2', 'Due Friday', ''], ['Loan laptop 7', 'Late', 'late'], ['Store room key', 'Returned', 'well']] },
  { name: 'Team', text: 'See who is on leave, take minutes in your huddles, and let colleagues send requests without an account.',
    rows: [['Kim', 'Away Thursday', ''], ['Huddle', 'Monday 9:30', ''], ['Requests', '3 new', '']] },
] as const;

/** Where a sign-in on the front page may go on to. */
const NEXT: readonly string[] = ['/organisations', '/register'];

/** The front page: what Servie does, what it looks like, and one way in. */
@Component({
  selector: 'servie-front',
  standalone: true,
  imports: [BellComponent, FrameComponent, GoogleButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <servie-frame [wide]="true" [signedIn]="signedIn()" (signOut)="signOut()">
      <section class="opening">
        <h1>The week at your help desk</h1>
        <p class="lead">Bring the ticket exports you already have, and Servie shows you what came in and what it was about. You can keep track of your team's tasks, assets and leave here too.</p>
        @if (notice === 'not-finished') {<p class="problem" role="alert">Signing in with Google didn't finish. Try again.</p>}
        @if (notice === 'unreachable') {<p class="problem" role="alert">The sign-in service didn't answer. Try again in a moment.</p>}
        @if (signedIn()) {
          <a class="btn btn-lg btn-primary" href="#/organisations">Open your organisations</a>
        } @else {
          <button servieGoogle [disabled]="leaving()" (click)="signIn()">Continue with Google</button>
        }
        <p class="preview">
          <strong>This is an early preview.</strong> Lost data can't be restored, so keep your own copies.
          You can also <a [href]="code" rel="noopener">host the code yourself</a>.
        </p>
      </section>
      <servie-bell [dark]="theme() === 'dark'" />

      <figure>
        <picture>
          <source media="(max-width: 600px)" [attr.srcset]="'front/home-phone-' + theme() + '.webp'" width="780" height="1560" />
          <img [src]="'front/home-' + theme() + '.webp'" width="2560" height="1600" [alt]="picture" fetchpriority="high" />
        </picture>
        <figcaption>Home, with sample data</figcaption>
      </figure>

      <section class="parts">
        <h2>What your team can do with Servie</h2>
        <div class="rack">
          @for (part of parts; track part.name) {
            <div>
              <h3>{{ part.name }}</h3>
              <p>{{ part.text }}</p>
              <ul>
                @for (row of part.rows; track row[0]) {<li><span>{{ row[0] }}</span><b [class]="row[2]">{{ row[1] }}</b></li>}
              </ul>
            </div>
          }
        </div>
        <p class="sample">Sample data</p>
      </section>

      <section class="in">
        <h2>Getting started</h2>
        <p>To start, you register your organisation and add your teammates by email address. Everyone signs in with Google, so there are no new passwords to remember.
          For now, you need an invitation to register.</p>
        <p>Your data is kept in a database in Singapore. When you import tickets, Servie replaces the names of callers and staff with numbers.
          For the details, read the <a href="#/privacy">privacy notice</a>.</p>
      </section>
    </servie-frame>
  `,
  styles: [
    OUTER_STYLES,
    `
      :host { display: block; position: relative; isolation: isolate; }
      servie-bell { position: absolute; z-index: -1; inset: 0 0 auto; height: 860px; }
      servie-frame, .opening { pointer-events: none; }            /* the bell behind the words can be pressed */
      servie-frame ::ng-deep header, servie-frame ::ng-deep footer, .in, .parts, figure, .opening > *, servie-bell { pointer-events: auto; }
      .opening { display: grid; align-content: start; gap: 24px; justify-items: start; min-height: 690px; padding-top: 34px; }
      h1 { max-width: 7ch; margin-left: -0.04em; font-size: clamp(56px, 7.4vw, 104px); font-weight: 280 !important; line-height: 0.98; letter-spacing: -0.03em !important; }
      .lead { max-width: 25em; font-size: clamp(18px, 1.5vw, 21px); }
      .preview { max-width: 27em; font-size: 15.5px; }
      .preview strong { color: var(--ink); }
      h2 { font-size: clamp(34px, 4.4vw, 60px); font-weight: 300 !important; line-height: 1.04; letter-spacing: -0.025em !important; text-wrap: balance; }
      h3 { margin: 0; font: 430 25px/1.2 var(--font-display); letter-spacing: -0.015em; }
      figure { margin: 40px 0 0; }
      picture { display: block; overflow: hidden; border: 1px solid var(--line-strong); border-radius: var(--r3); background: var(--panel); box-shadow: var(--neu-raised); }
      img { display: block; width: 100%; height: auto; }
      figcaption, .sample { padding-top: 12px; color: var(--ink-3); font-size: 15px; }
      .parts { padding-top: 88px; }
      .parts h2 { max-width: 15ch; }
      .rack { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 1px; margin-top: 40px; overflow: hidden; border: 1px solid var(--line); border-radius: var(--r3); background: var(--line); }
      .rack > div { display: flex; flex-direction: column; padding: 26px 24px 18px; background: var(--panel); }
      .rack p { margin: 8px 0 20px; font-size: 16px; }
      ul { margin: auto 0 0; padding: 0; list-style: none; }
      li { display: flex; justify-content: space-between; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line); font-size: 15px; line-height: 1.4; }
      b { flex: none; font-weight: 600; }
      .late { color: var(--danger); }
      .well { color: var(--ok); }
      .in { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); gap: 14px 48px; padding-top: 88px; }
      .in h2 { grid-row: span 2; font-size: clamp(30px, 3.4vw, 46px); max-width: 10ch; }
      .in p { font-size: 17px; }
      @media (max-width: 1080px) { .rack { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      @media (max-width: 899px) {
        servie-bell { position: relative; z-index: auto; width: 100vw; height: min(92vw, 460px); margin: 8px calc(50% - 50vw) -8px; }
        .opening { min-height: 0; padding-top: 8px; }
        .in { grid-template-columns: minmax(0, 1fr); }
        .in h2 { grid-row: auto; max-width: none; }
      }
      @media (max-width: 600px) {
        .rack { grid-template-columns: minmax(0, 1fr); }
        .parts, .in { padding-top: 60px; }
        button[servieGoogle], .btn-lg { width: 100%; }
      }
    `,
  ],
})
export class FrontPage {
  private readonly themes = inject(ThemeService);
  private readonly next = inject(ActivatedRoute).snapshot.queryParamMap.get('next');
  private readonly session = keeper();
  protected readonly parts = PARTS;
  protected readonly code = SOURCE_CODE;
  protected readonly picture =
    'Servie\'s Home page: how many tickets came in last week, their topics and days, and what the team has open.';
  protected readonly notice = this.session.takeNotice();
  protected readonly theme = computed(() => this.themes.theme());
  protected readonly signedIn = signal(this.session.signedIn);
  protected readonly leaving = signal(false);

  protected signIn(): void {
    this.leaving.set(true);
    void this.session.begin({ address: null, path: NEXT.find((path) => path === this.next) ?? NEXT[0] });
  }

  protected signOut(): void {
    this.signedIn.set(false);
    void this.session.signOut();
  }
}
