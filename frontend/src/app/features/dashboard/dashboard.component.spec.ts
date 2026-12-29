import { DatePipe } from '@angular/common';
import { Component, input, signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { RouterLink, provideRouter } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideUpload } from '@ng-icons/lucide';
import { AuthService } from '../../core/auth.service';
import { SegmentedComponent } from '../tickets/ui/segmented.component';
import { DashboardComponent } from './dashboard.component';
import { HOME_MODE_KEY } from './home-mode';
import { HomePulseStore } from './home-pulse.store';

@Component({ selector: 'app-home-editorial', standalone: true, template: 'editorial' })
class EditorialStub {
  readonly entrance = input('rise');
}

@Component({ selector: 'app-home-glance', standalone: true, template: 'glance' })
class GlanceStub {}

@Component({ selector: 'app-home-freshness', standalone: true, template: 'Data to 5 Oct' })
class FreshnessStub {
  readonly sources = input<unknown>(null);
  readonly error = input<string | null>(null);
  readonly today = input<Date | null>(null);
}

const store = {
  today: signal(new Date(2026, 9, 9)),
  sources: signal(null),
  sourcesError: signal(null),
  notice: signal(''),
  state: signal('ready'),
  showTickets: signal(true),
  retry: () => undefined,
};

describe('DashboardComponent (Home mode switch)', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let el: HTMLElement;

  function create(): void {
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [provideRouter([]), { provide: AuthService, useValue: { user: signal({ full_name: 'Maria Santos' }) } }],
    });
    TestBed.overrideComponent(DashboardComponent, {
      set: {
        imports: [DatePipe, RouterLink, NgIcon, SegmentedComponent, EditorialStub, GlanceStub, FreshnessStub],
        providers: [{ provide: HomePulseStore, useValue: store }, provideIcons({ lucideUpload })],
      },
    });
    fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  }

  function option(label: string): HTMLButtonElement {
    return Array.from(el.querySelectorAll<HTMLButtonElement>('tk-segmented button')).find((b) => b.textContent?.trim() === label)!;
  }

  beforeEach(() => localStorage.removeItem(HOME_MODE_KEY));
  afterEach(() => localStorage.removeItem(HOME_MODE_KEY));

  it('opens in Editorial by default, with the full name in the dateline', () => {
    create();
    expect(el.querySelector('app-home-editorial')).not.toBeNull();
    expect(el.querySelector('app-home-glance')).toBeNull();
    expect(option('Editorial').getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('.dateline')?.textContent).toContain('Maria Santos');
  });

  it('keeps the switch alone in its bar and the dateline inside the Editorial layer, so a switch never moves either', () => {
    create();
    const bar = el.querySelector('.bar')!;
    expect(Array.from(bar.children).map((c) => c.tagName.toLowerCase())).toEqual(['tk-segmented']);
    expect(el.querySelector('.stage .layer.ed .dateline')).not.toBeNull();
    expect(el.querySelector('.stage .layer.ed app-home-editorial')).not.toBeNull();
  });

  it('opens in the remembered mode, and ignores a value it does not know', () => {
    localStorage.setItem(HOME_MODE_KEY, 'glance');
    create();
    expect(el.querySelector('app-home-glance')).not.toBeNull();
    expect(el.querySelector('.dateline')).toBeNull();
    expect(option('Glance').getAttribute('aria-pressed')).toBe('true');
    TestBed.resetTestingModule();
    localStorage.setItem(HOME_MODE_KEY, '{oops');
    create();
    expect(el.querySelector('app-home-editorial')).not.toBeNull();
  });

  it('crossfades to the other mode and remembers it', fakeAsync(() => {
    create();
    option('Glance').click();
    fixture.detectChanges();
    expect(localStorage.getItem(HOME_MODE_KEY)).toBe('glance');
    const editorial = el.querySelector('.layer.ed');
    expect(editorial?.classList).toContain('leaving');
    expect(editorial?.getAttribute('aria-hidden')).toBe('true');
    expect(editorial?.querySelector('.dateline')).withContext('the dateline fades out with its layout').not.toBeNull();
    expect(el.querySelector('app-home-glance')?.classList).toContain('arrive');
    tick(240);
    fixture.detectChanges();
    expect(el.querySelector('app-home-editorial')).toBeNull();
    expect(el.querySelector('.dateline')).toBeNull();
    expect(el.querySelector('app-home-glance')).not.toBeNull();
    expect(option('Glance').getAttribute('aria-pressed')).toBe('true');
  }));

  it('switches in Editorial without replaying its first-visit entrance', fakeAsync(() => {
    localStorage.setItem(HOME_MODE_KEY, 'glance');
    create();
    option('Editorial').click();
    fixture.detectChanges();
    tick(240);
    fixture.detectChanges();
    const editorial = fixture.debugElement.query((d) => d.name === 'app-home-editorial');
    expect((editorial.componentInstance as EditorialStub).entrance()).toBe('none');
    expect(localStorage.getItem(HOME_MODE_KEY)).toBe('editorial');
  }));

  it('shows no ticket freshness or upload link without tickets: view', () => {
    store.showTickets.set(false);
    try {
      create();
      expect(el.querySelector('app-home-freshness')).toBeNull();
      expect(el.querySelector('.up')).toBeNull();
      expect(el.querySelector('.dateline')?.textContent).toContain('Maria Santos');
    } finally {
      store.showTickets.set(true);
    }
  });
});
