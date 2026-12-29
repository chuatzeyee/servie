import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideMoon, lucideSun } from '@ng-icons/lucide';
import { ThemeService } from '@app/core/theme.service';
import { SOURCE_CODE } from '../legal/operator';
import { BrandComponent } from './brand.component';

/** Around every page that is not the app itself: the brand, the theme, sign out, and the documents. The links
 * are plain ones, since the same frame stands in an organisation's place and outside any. */
@Component({
  selector: 'servie-frame',
  standalone: true,
  imports: [BrandComponent, NgIcon],
  providers: [provideIcons({ lucideMoon, lucideSun })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <a class="home" href="#/" aria-label="Servie, front page"><servie-brand /></a>
      @if (signedIn()) {<button type="button" class="btn btn-ghost" (click)="signOut.emit()">Sign out</button>}
      <button type="button" class="icon-btn" (click)="theme.toggle()" [attr.aria-label]="theme.theme() === 'light' ? 'Dark mode' : 'Light mode'">
        <ng-icon [name]="theme.theme() === 'light' ? 'lucideMoon' : 'lucideSun'" size="18" aria-hidden="true" />
      </button>
    </header>
    <main [class.wide]="wide()"><ng-content /></main>
    <footer>
      <a class="foot" href="#/terms">Terms</a>
      <a class="foot" href="#/privacy">Privacy notice</a>
      <a class="foot" href="#/agreement">Data processing agreement</a>
      <a class="foot" [href]="code" rel="noopener">Source code</a>
    </footer>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 100dvh; }
    header, main, footer { --edge: max(20px, env(safe-area-inset-left, 0px)); width: calc(100% - 2 * var(--edge)); max-width: 632px; margin: 0 auto; }
    header, footer, main.wide { max-width: 1120px; }
    header { display: flex; align-items: center; gap: var(--s2); padding-block: 18px; }
    .home { display: inline-flex; min-height: 44px; margin-right: auto; border-radius: var(--r1); }
    main { flex: 1; display: grid; align-content: start; gap: var(--s4); padding-block: clamp(16px, 5vh, 56px) 72px; }
    footer { display: flex; flex-wrap: wrap; gap: 4px 26px; padding-block: 18px 26px; border-top: 1px solid var(--line); }
    .foot { padding-block: 10px; color: var(--ink-3); font-size: 15px; }
    @media (hover: hover) { .foot:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; } }
  `,
})
export class FrameComponent {
  protected readonly theme = inject(ThemeService);
  protected readonly code = SOURCE_CODE;
  readonly wide = input(false);
  readonly signedIn = input(false);
  readonly signOut = output<void>();
}
