import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronLeft, lucideChevronRight } from '@ng-icons/lucide';
import { AuthService } from '../core/auth.service';
import { OrgBannerComponent } from '../core/org-banner.component';
import { BRAND } from '../core/edition';
import { AccountMenuComponent } from './account-menu.component';
import { MobileNavComponent } from './mobile-nav.component';
import { readNavCollapsed, writeNavCollapsed } from './nav-collapse';
import { NAV_ICONS, NavItem, pathOf, visibleItems } from './nav-items';
import { NotificationBellComponent } from './notification-bell.component';
import { PasswordDialogComponent } from './password-dialog.component';
import { trackRailTips } from './rail-tips';
import { SHELL_RAIL_STYLES } from './shell-rail.styles';
import { WordmarkComponent } from './wordmark.component';

interface NavGroup {
  readonly name: string;
  readonly items: NavItem[];
}

/** paths whose pages are dense data views: the ambient glow stays still there */
const CALM_PREFIXES = ['/tickets', '/dashboard'];

@Component({
  selector: 'app-shell',
  standalone: true,
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    NgIcon,
    WordmarkComponent,
    OrgBannerComponent,
    NotificationBellComponent,
    AccountMenuComponent,
    MobileNavComponent,
    PasswordDialogComponent,
  ],
  providers: [provideIcons({ ...NAV_ICONS, lucideChevronLeft, lucideChevronRight })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.calm]': 'calm()', '[class.viewing-as]': 'viewingAs()' },
  template: `
    @if (viewingAs()) {
      <div class="view-as-banner" role="status">
        <span>Viewing as <strong>{{ viewedAsName() }}</strong></span>
        <button type="button" class="view-as-exit" (click)="exitViewAs()">Exit</button>
      </div>
    }
    <app-org-banner />
    <div class="orb orb-a" aria-hidden="true"></div>
    <div class="orb orb-b" aria-hidden="true"></div>
    <div class="frame" [class.collapsed]="collapsed()">
      <aside class="side" #side>
        <div class="brand">
          <a class="brand-mark" routerLink="/dashboard" [attr.aria-label]="brand + ' home'">
            <app-wordmark />
          </a>
          <app-notification-bell />
        </div>
        <button
          type="button"
          class="rail-toggle"
          aria-controls="side-nav"
          [attr.aria-expanded]="!collapsed()"
          [attr.aria-label]="collapsed() ? 'Expand navigation' : 'Collapse navigation'"
          (click)="toggleNav()"
        >
          <ng-icon [name]="collapsed() ? 'lucideChevronRight' : 'lucideChevronLeft'" size="14" aria-hidden="true" />
        </button>

        <nav class="side-nav" id="side-nav" aria-label="Main" #nav>
          @for (g of groups(); track g.name) {
            @if (g.name) {
              <span class="nav-group">{{ g.name }}</span>
            }
            @for (item of g.items; track item.path) {
              <a
                [routerLink]="item.path"
                routerLinkActive="on"
                ariaCurrentWhenActive="page"
                [attr.aria-label]="item.label"
                [class.tickets]="item.path === '/tickets'"
              >
                <ng-icon [name]="item.icon" size="18" aria-hidden="true" />
                <span class="label">{{ item.label }}</span>
              </a>
            }
          }
        </nav>

        <div class="side-foot">
          <app-account-menu [rail]="collapsed()" (changePassword)="pwOpen.set(true)" />
        </div>
      </aside>

      <main class="main" #main>
        <router-outlet />
      </main>
    </div>

    <app-mobile-nav [path]="path()" (changePassword)="pwOpen.set(true)" />

    @if (pwOpen()) {
      <app-password-dialog (closed)="pwOpen.set(false)" />
    }
  `,
  styles: [
    `
    :host(.calm) .orb { animation-play-state: paused; opacity: calc(var(--orb-opacity) * 0.45); }
    /* persistent, read-only session banner: fixed above everything (including the mobile top
       bar) so it stays visible on every page a Head's "View as" session can reach */
    .view-as-banner {
      position: fixed; inset-block-start: 0; inset-inline: 0; z-index: var(--z-toast);
      display: flex; align-items: center; justify-content: center; gap: var(--s3);
      height: var(--view-as-h, 40px);
      padding: 0 var(--s4);
      background: var(--warn);
      color: var(--duty-ink);
      border-bottom: 1px solid var(--line);
      font-family: var(--font-ui);
      font-size: 14px; font-weight: 600;
    }
    .view-as-exit {
      min-height: var(--ctl-h-sm);
      padding: 2px 16px;
      border: 1px solid currentColor;
      border-radius: 999px;
      background: transparent;
      color: inherit;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    /* the page is a column: the organisation's banner, however many lines it takes, then the frame */
    :host { display: flex; flex-direction: column; height: 100vh; height: 100dvh; }
    /* and it starts below the "Viewing as" banner rather than under it */
    :host(.viewing-as) { padding-block-start: var(--view-as-h, 40px); }
    /* no z-index here: a stacking context would trap the bell sheet under the bottom bar */
    .frame {
      position: relative;
      display: grid; grid-template-columns: 280px minmax(0, 1fr);
      flex: 1; min-height: 0; overflow: hidden;
    }
    .side {
      display: flex; flex-direction: column; gap: var(--s3); min-height: 0;
      padding: var(--s4) var(--s3) var(--s2);
      border-right: 1px solid var(--line);
      overflow: hidden;
    }
    .brand { display: flex; align-items: center; justify-content: space-between; gap: var(--s2); padding: 0 var(--s1) 0 var(--s2); }
    .brand-mark {
      display: inline-flex; align-items: center; gap: 10px;
      color: var(--ink); font-family: var(--font-mono); font-size: 22px; font-weight: 600; letter-spacing: 0.02em;
      line-height: 1; border-radius: var(--r1); transition: color var(--dur-1) var(--ease-out);
    }
    .brand-mark { --logo-h: 24px; }
    /* only the links scroll, so the brand row and the account stay in reach on short screens;
       the nav spans the sidebar's padding so focus rings are not clipped */
    .side-nav {
      display: flex; flex-direction: column; gap: 2px; flex: 1; min-height: 0;
      margin: 0 calc(-1 * var(--s3)); padding: var(--s1) var(--s3);
      overflow: hidden auto; overscroll-behavior: contain; scrollbar-width: thin;
    }
    .side-nav > * { flex-shrink: 0; }
    .nav-group {
      padding: var(--s4) var(--s3) var(--s1);
      font-size: 12px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: var(--ink-4);
    }
    .side-nav a {
      display: flex; align-items: center; gap: var(--s3); min-height: 40px; padding: 0 var(--s3);
      border-radius: var(--r2); color: var(--ink-2); font-size: 15px; font-weight: 500;
      transition: background-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .side-nav a ng-icon { color: var(--ink-3); transition: color var(--dur-1) var(--ease-out), transform var(--dur-2) var(--ease-key); }
    .side-nav a:active { transform: scale(0.98); box-shadow: var(--neu-pressed); }
    .side-nav a.tickets ng-icon { color: var(--duty); }
    /* the section you are in is a latched console key: pressed into the panel, its icon lit */
    .side-nav a.on { background: var(--duty-tint); box-shadow: var(--neu-latched); color: var(--ink); font-weight: 600; }
    .side-nav a.on ng-icon { color: var(--duty); }
    .side-foot { border-top: 1px solid var(--line-soft); padding-top: var(--s2); }
    @media (hover: hover) {
      .side-nav a:not(.on):hover { background: var(--raise); box-shadow: var(--neu-key); color: var(--ink); }
      .side-nav a:not(.on):hover ng-icon { color: var(--ink-2); transform: translateX(2px); }
      .brand-mark:hover { color: var(--duty-hover); }
    }

    .main {
      position: relative; overflow-x: hidden; overflow-y: auto;
      padding: var(--s6) var(--s7);
      scroll-padding-top: calc(var(--sticky-h, 0px) + 12px);
    }

    @media (max-width: 1000px) {
      .frame { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
      /* top bar: brand left, [bell][avatar] right */
      .side {
        flex-direction: row; align-items: center; gap: var(--s2); overflow: visible;
        min-height: calc(var(--mobile-top-h) + env(safe-area-inset-top, 0px));
        padding: env(safe-area-inset-top, 0px) max(var(--s3), env(safe-area-inset-right, 0px)) 0 max(var(--s3), env(safe-area-inset-left, 0px));
        border-right: none; border-bottom: 1px solid transparent; background: var(--void);
        transition: border-color var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
      }
      .frame.scrolled .side { border-bottom-color: var(--line); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25); }
      .brand { display: contents; }
      .brand-mark { margin-right: auto; padding-left: 2px; font-size: 20px; }
      .brand-mark { --logo-h: 20px; }
      .side-nav { display: none; }
      .side-foot { border-top: none; padding-top: 0; }
      .main {
        padding: var(--s5) var(--s5) calc(var(--above-nav) + var(--s5));
        scroll-padding-bottom: calc(var(--above-nav) + var(--s3));
      }
      .orb { display: none; }
    }
    @media (max-width: 600px) {
      .main {
        padding: var(--s4) max(var(--s3), env(safe-area-inset-right, 0px)) calc(var(--above-nav) + var(--s5))
          max(var(--s3), env(safe-area-inset-left, 0px));
      }
    }
  `,
    SHELL_RAIL_STYLES,
  ],
})
export class ShellComponent implements AfterViewInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly zone = inject(NgZone);
  private readonly main = viewChild<ElementRef<HTMLElement>>('main');
  private readonly nav = viewChild<ElementRef<HTMLElement>>('nav');
  private lastPath = '';
  private readonly onScroll = () => this.markScrolled();
  private stopRailTips = (): void => undefined;

  protected readonly brand = BRAND;
  protected readonly pwOpen = signal(false);
  protected readonly path = signal('');
  protected readonly calm = computed(() => CALM_PREFIXES.some((p) => this.path().startsWith(p)));
  /** desktop sidebar folded to its icon rail; read before the first render, so a reload never animates */
  protected readonly collapsed = signal(readNavCollapsed());

  protected readonly groups = computed<NavGroup[]>(() => {
    const items = visibleItems((m, level) => this.auth.can(m, level));
    const names = [...new Set(items.map((i) => i.group))];
    return names.map((name) => ({ name, items: items.filter((i) => i.group === name) }));
  });

  protected readonly viewingAs = this.auth.viewingAs;
  protected readonly viewedAsName = computed(() => this.auth.user()?.full_name ?? '');

  constructor() {
    inject(Router)
      .events
      .pipe(
        filter((e): e is NavigationEnd => e instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((e) => this.track(e.urlAfterRedirects));
  }

  ngAfterViewInit(): void {
    this.zone.runOutsideAngular(() => {
      this.main()?.nativeElement.addEventListener('scroll', this.onScroll, { passive: true });
      // rail tooltips are fixed, so they follow their link through --tip-y (rail-tips.ts)
      const nav = this.nav()?.nativeElement;
      if (nav) {
        this.stopRailTips = trackRailTips(nav, () => this.collapsed());
      }
    });
  }

  ngOnDestroy(): void {
    this.main()?.nativeElement.removeEventListener('scroll', this.onScroll);
    this.stopRailTips();
  }

  protected toggleNav(): void {
    const next = !this.collapsed();
    this.collapsed.set(next);
    writeNavCollapsed(next);
  }

  protected exitViewAs(): void {
    void this.auth.endViewAs();
  }

  /** New page (path changed, not just its query): start at the top. Tab titles come from the routes. */
  private track(url: string): void {
    const path = pathOf(url);
    const main = this.main()?.nativeElement;
    if (main && this.lastPath && path !== this.lastPath) {
      main.scrollTop = 0;
      this.markScrolled();
    }
    this.lastPath = path;
    this.path.set(path);
  }

  private markScrolled(): void {
    const main = this.main()?.nativeElement;
    main?.parentElement?.classList.toggle('scrolled', main.scrollTop > 4);
  }
}
