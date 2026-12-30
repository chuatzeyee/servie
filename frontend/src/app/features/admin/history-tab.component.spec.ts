import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { HistoryRow } from '../../core/models';
import { OrgProfileService } from '../../core/org-profile.service';
import { AccessService } from './access.service';
import { HistoryTabComponent } from './history-tab.component';
import { OrgService } from './org.service';

const row = (id: number, over: Partial<HistoryRow> = {}): HistoryRow => ({
  id, at: '2026-12-20T02:00:00Z', actor: { id: 1, full_name: 'Ada Lim' }, action: 'user_set_profile', kind: 'user', entity_type: 'user', entity_id: 2,
  detail: { before: { profile_id: 1 }, after: { profile_id: 2 } }, ...over,
});

describe('HistoryTabComponent', () => {
  let fixture: ComponentFixture<HistoryTabComponent>;
  let history: jasmine.Spy;
  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const said = (): string[] => Array.from(el().querySelectorAll('.said')).map((p) => p.textContent!.trim());
  const settle = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };

  async function show(...pages: HistoryRow[][]): Promise<void> {
    history = jasmine.createSpy('history').and.returnValues(...pages.map((p) => Promise.resolve(p)));
    TestBed.configureTestingModule({
      providers: [
        { provide: ApiService, useValue: { get: () => of([{ id: 1, full_name: 'Ada Lim' }, { id: 2, full_name: 'Kim Lee' }]) } },
        { provide: AccessService, useValue: { history, listProfiles: () => Promise.resolve([{ id: 1, name: 'Engineer' }, { id: 2, name: 'Head' }]), listModules: () => Promise.resolve([]) } },
        { provide: OrgService, useValue: { load: () => Promise.resolve({ titles: [], teams: [] }) } },
        { provide: OrgProfileService, useValue: { profile: signal({ timezone: 'Asia/Singapore' }) } },
      ],
    });
    fixture = TestBed.createComponent(HistoryTabComponent);
    fixture.detectChanges();
    await settle();
  }

  it('says what was done, and opens the values under it', async () => {
    await show([row(1)]);
    expect(said()).toEqual(["Ada Lim changed Kim Lee's profile from Engineer to Head"]);
    const more = el().querySelector<HTMLButtonElement>('.more')!;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    more.click();
    fixture.detectChanges();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(Array.from(el().querySelectorAll('td')).map((td) => td.textContent)).toEqual(['Engineer', 'Head']);
  });

  it('says what it will keep while there is nothing', async () => {
    await show([]);
    expect(el().querySelector('.empty')!.textContent).toContain('Nothing has been changed yet');
    expect(el().querySelector<HTMLButtonElement>('.csv')!.disabled).toBeTrue();
  });

  it('asks the server for a kind, and searches what is loaded', async () => {
    await show([row(2), row(1, { action: 'disable_user', detail: {} })], [row(2)]);
    const search = el().querySelector<HTMLInputElement>('.search')!;
    search.value = 'deactivated';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(said()).toEqual(["Ada Lim deactivated Kim Lee's account"]);
    expect(el().querySelector('footer')!.textContent).toContain('1 of 2 entries');
    el().querySelector<HTMLButtonElement>('[data-kind=user]')!.click();
    await settle();
    expect(history.calls.mostRecent().args[0]).toEqual({ user_id: undefined, kind: 'user', limit: 100, before_id: undefined });
  });

  it('says how far back it goes while older entries are not loaded, then loads them', async () => {
    await show(Array.from({ length: 100 }, (_, i) => row(200 - i)), [row(5)]);
    expect(el().querySelector('footer')!.textContent).toMatch(/back to Sunday 20 December.*Older ones aren't loaded yet\./);
    el().querySelector<HTMLButtonElement>('.older')!.click();
    await settle();
    expect(history.calls.mostRecent().args[0].before_id).toBe(101);
    expect(said().length).toBe(101);
    expect(el().querySelector('.older')).toBeNull();
  });
});
