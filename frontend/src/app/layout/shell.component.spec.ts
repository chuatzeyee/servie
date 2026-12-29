import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { RouterLink, RouterLinkActive, RouterOutlet, provideRouter } from '@angular/router';
import { NgIcon } from '@ng-icons/core';
import { AuthService } from '../core/auth.service';
import { OrgBannerComponent } from '../core/org-banner.component';
import { OrgProfile, OrgProfileService } from '../core/org-profile.service';
import { NAV_COLLAPSED_KEY } from './nav-collapse';
import { ShellComponent } from './shell.component';
import { WordmarkComponent } from './wordmark.component';

@Component({ selector: 'app-notification-bell', standalone: true, template: '<button type="button">Notifications</button>' })
class BellStub {}

@Component({ selector: 'app-account-menu', standalone: true, template: '<button type="button">Account menu</button>' })
class AccountStub {
  readonly rail = input(false);
  readonly changePassword = output<void>();
}

@Component({ selector: 'app-mobile-nav', standalone: true, template: '' })
class MobileNavStub {
  readonly path = input('');
  readonly changePassword = output<void>();
}

@Component({ selector: 'app-password-dialog', standalone: true, template: '' })
class PasswordStub {
  readonly closed = output<void>();
}

const auth = {
  can: () => true,
  user: signal({ full_name: 'UI Test', role: 'admin' }),
  viewingAs: signal(false),
  endViewAs: () => Promise.resolve(),
};

const org = {
  profile: signal<OrgProfile>({ name: 'Northwind', short_name: 'Tech', division: '', email_label: 'Work email', title_label: 'Position', approver: 'an administrator', banner: '', email_domains: [], timezone: 'UTC', fy_start_month: 1, example_location: 'Hall', example_request: 'Move a desk', request_audience: 'staff', has_logo: false, setup_needed: false }),
  logoUrl: () => 'data:image/png,',
};

describe('ShellComponent (collapsible sidebar)', () => {
  let fixture: ComponentFixture<ShellComponent>;
  let el: HTMLElement;

  function create(): void {
    TestBed.configureTestingModule({
      imports: [ShellComponent],
      providers: [provideRouter([]), { provide: AuthService, useValue: auth }, { provide: OrgProfileService, useValue: org }],
    });
    TestBed.overrideComponent(ShellComponent, {
      set: {
        imports: [
          RouterOutlet,
          RouterLink,
          RouterLinkActive,
          NgIcon,
          WordmarkComponent,
          OrgBannerComponent,
          BellStub,
          AccountStub,
          MobileNavStub,
          PasswordStub,
        ],
      },
    });
    fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  }

  const toggle = (): HTMLButtonElement => el.querySelector<HTMLButtonElement>('button.rail-toggle')!;
  const frame = (): HTMLElement => el.querySelector<HTMLElement>('.frame')!;
  const click = (): void => {
    toggle().click();
    fixture.detectChanges();
  };

  beforeEach(() => localStorage.removeItem(NAV_COLLAPSED_KEY));
  afterEach(() => localStorage.removeItem(NAV_COLLAPSED_KEY));

  it('opens expanded, with a keyboard-reachable toggle that names its action', () => {
    create();
    expect(frame().classList).not.toContain('collapsed');
    const t = toggle();
    expect(t.getAttribute('type')).toBe('button');
    expect(t.tabIndex).toBe(0);
    expect(t.disabled).toBeFalse();
    expect(t.getAttribute('aria-expanded')).toBe('true');
    expect(t.getAttribute('aria-label')).toBe('Collapse navigation');
  });

  it('shows the organisation banner only when one is set, clear of the Viewing as banner', () => {
    create();
    document.body.appendChild(el);
    const banner = (): HTMLElement | null => el.querySelector('.org-banner');
    expect(banner()).toBeNull();
    try {
      org.profile.update((p) => ({ ...p, banner: 'INTERNAL USE ONLY' }));
      auth.viewingAs.set(true);
      fixture.detectChanges();
      expect(banner()!.textContent).toBe('INTERNAL USE ONLY');
      const page = el.getBoundingClientRect(); // the fixed Viewing as banner covers its first 40px
      const viewAs = el.querySelector('.view-as-banner')!.getBoundingClientRect();
      expect(banner()!.getBoundingClientRect().top - page.top).toBeGreaterThanOrEqual(viewAs.height);
      expect(frame().getBoundingClientRect().top).toBeGreaterThanOrEqual(banner()!.getBoundingClientRect().bottom);
      expect(frame().getBoundingClientRect().bottom).toBeCloseTo(page.bottom, 0);
    } finally {
      auth.viewingAs.set(false);
      org.profile.update((p) => ({ ...p, banner: '' }));
    }
  });

  it('shows the logo before the wordmark only when there is one', () => {
    create();
    expect(el.querySelector('.brand-mark img')).toBeNull();
    org.profile.update((p) => ({ ...p, has_logo: true }));
    fixture.detectChanges();
    expect(el.querySelector('.brand-mark img')?.getAttribute('alt')).toBe('');
    org.profile.update((p) => ({ ...p, has_logo: false }));
  });

  it('points the toggle at the navigation it folds', () => {
    create();
    const id = toggle().getAttribute('aria-controls');
    expect(id).toBeTruthy();
    expect(el.querySelector(`#${id}`)?.tagName.toLowerCase()).toBe('nav');
  });

  it('folds to the icon rail on click, remembers it, and keeps the bell and account', () => {
    create();
    click();
    expect(frame().classList).toContain('collapsed');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(toggle().getAttribute('aria-label')).toBe('Expand navigation');
    expect(localStorage.getItem(NAV_COLLAPSED_KEY)).toBe('true');
    expect(el.querySelector('aside app-notification-bell')).not.toBeNull();
    expect(el.querySelector('aside app-account-menu')).not.toBeNull();
  });

  it('opens folded when remembered, and expands again', () => {
    localStorage.setItem(NAV_COLLAPSED_KEY, 'true');
    create();
    expect(frame().classList).toContain('collapsed');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    click();
    expect(frame().classList).not.toContain('collapsed');
    expect(toggle().getAttribute('aria-label')).toBe('Collapse navigation');
    expect(localStorage.getItem(NAV_COLLAPSED_KEY)).toBe('false');
  });

  it('opens expanded when storage holds junk', () => {
    localStorage.setItem(NAV_COLLAPSED_KEY, '{oops');
    create();
    expect(frame().classList).not.toContain('collapsed');
  });

  it('names every destination, so a rail icon keeps its label for tooltips and screen readers', () => {
    create();
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('.side-nav a'));
    expect(links.length).toBeGreaterThan(5);
    for (const a of links) {
      expect(a.getAttribute('aria-label')).withContext(a.href).toBe(a.textContent!.trim());
    }
  });

  it('tells the account menu when the sidebar is a rail', () => {
    create();
    const account = (): AccountStub => fixture.debugElement.query(By.directive(AccountStub)).componentInstance;
    expect(account().rail()).toBeFalse();
    click();
    expect(account().rail()).toBeTrue();
    click();
    expect(account().rail()).toBeFalse();
  });

  describe('rail tooltips', () => {
    const link = (i: number): HTMLAnchorElement => el.querySelectorAll<HTMLAnchorElement>('.side-nav a')[i];
    const over = (target: Element): void => {
      target.dispatchEvent(new Event('pointerover', { bubbles: true }));
    };
    const middle = (a: HTMLElement): string => {
      const r = a.getBoundingClientRect();
      return `${Math.round(r.top + r.height / 2)}px`;
    };

    it('level a link tooltip with its link when the pointer or focus reaches it', () => {
      localStorage.setItem(NAV_COLLAPSED_KEY, 'true');
      create();
      // the test window may be narrower than the desktop breakpoint, which hides the nav
      el.querySelector<HTMLElement>('.side-nav')!.style.display = 'flex';
      over(link(2).querySelector('ng-icon')!);
      expect(link(2).style.getPropertyValue('--tip-y')).toBe(middle(link(2)));
      link(4).focus();
      expect(document.activeElement).toBe(link(4));
      expect(link(4).style.getPropertyValue('--tip-y')).toBe(middle(link(4)));
      expect(middle(link(4))).not.toBe(middle(link(2)));
    });

    it('leave the links alone while the sidebar is expanded', () => {
      create();
      el.querySelector<HTMLElement>('.side-nav')!.style.display = 'flex';
      over(link(2));
      link(4).focus();
      expect(link(2).style.getPropertyValue('--tip-y')).toBe('');
      expect(link(4).style.getPropertyValue('--tip-y')).toBe('');
    });

    it('stop listening when the shell goes away', () => {
      localStorage.setItem(NAV_COLLAPSED_KEY, 'true');
      create();
      const a = link(1);
      fixture.destroy();
      over(a);
      expect(a.style.getPropertyValue('--tip-y')).toBe('');
    });
  });

  describe('"View as" banner', () => {
    afterEach(() => {
      auth.viewingAs.set(false);
      auth.user.set({ full_name: 'UI Test', role: 'admin' });
    });

    it('is absent for an ordinary session', () => {
      create();
      expect(el.querySelector('.view-as-banner')).toBeNull();
    });

    it('shows the viewed person\'s name and an Exit action during a "View as" session', () => {
      auth.viewingAs.set(true);
      auth.user.set({ full_name: 'Target Person', role: 'engineer' });
      create();
      const banner = el.querySelector('.view-as-banner');
      expect(banner).not.toBeNull();
      expect(banner?.textContent).toContain('Target Person');
    });

    it('calls endViewAs() when Exit is clicked', () => {
      auth.viewingAs.set(true);
      auth.user.set({ full_name: 'Target Person', role: 'engineer' });
      const endViewAs = spyOn(auth, 'endViewAs').and.callThrough();
      create();
      el.querySelector<HTMLButtonElement>('.view-as-exit')!.click();
      expect(endViewAs).toHaveBeenCalled();
    });
  });
});
