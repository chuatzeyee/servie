import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AppSettings } from '../../core/models';
import { AuthService } from '../../core/auth.service';
import { OrgProfileService } from '../../core/org-profile.service';
import { OrgProfileCardComponent } from './org-profile-card.component';
import { SettingsDraft } from './settings/settings-draft';
import { APP_SETTINGS } from './settings-fixtures';
import { SettingsService } from './settings.service';

describe('OrgProfileCardComponent', () => {
  let fixture: ComponentFixture<OrgProfileCardComponent>;
  let draft: SettingsDraft;
  let patch: jasmine.Spy;
  let replaceLogo: jasmine.Spy;
  let removeLogo: jasmine.Spy;
  const hasLogo = signal(false);

  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const field = (id: string): HTMLInputElement => el().querySelector<HTMLInputElement>(`#org-${id}`)!;
  const type = (id: string, value: string): void => {
    field(id).value = value;
    field(id).dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  beforeEach(() => {
    patch = jasmine.createSpy('patch').and.callFake((c: Partial<AppSettings>) => Promise.resolve({ ...APP_SETTINGS, ...c }));
    replaceLogo = jasmine.createSpy('replaceLogo').and.resolveTo();
    removeLogo = jasmine.createSpy('removeLogo').and.resolveTo();
    hasLogo.set(false);
    TestBed.configureTestingModule({
      imports: [OrgProfileCardComponent],
      providers: [
        SettingsDraft,
        { provide: SettingsService, useValue: { patch, inTurn: (job: () => Promise<unknown>) => job() } },
        { provide: AuthService, useValue: { refresh: () => Promise.resolve() } },
        { provide: OrgProfileService, useValue: { load: () => Promise.resolve(), replaceLogo, removeLogo, profile: () => ({ name: 'Northwind', has_logo: hasLogo(), request_audience: 'staff' }), logoUrl: () => '' } },
      ],
    });
    draft = TestBed.inject(SettingsDraft);
    draft.accept(APP_SETTINGS);
    fixture = TestBed.createComponent(OrgProfileCardComponent);
    fixture.detectChanges();
  });

  it('labels every field and says what it does', () => {
    const inputs = Array.from(el().querySelectorAll<HTMLInputElement>('.field input'));
    expect(inputs.map((i) => i.labels?.[0].textContent)).toEqual(['Organisation name', 'IT team name', 'Division', 'Banner']);
    for (const i of inputs) expect(el().querySelector(`#${i.getAttribute('aria-describedby')}`)?.textContent).toBeTruthy();
    expect(field('org_name').value).toBe('Northwind');
  });

  it('shows the names in the picture of the app as they are typed', () => {
    type('short_name', 'Service Desk');
    type('division', 'Operations');
    type('banner', 'Internal');
    const shown = el().querySelector('app-preview')!.textContent!;
    expect(shown).toContain('Service Desk Ticket Analyser');
    expect(shown).toContain("For Operations staff. You don't need an account. The Service Desk team");
    expect(shown).toContain('Internal');
    expect(patch).not.toHaveBeenCalled();
  });

  it('keeps what is typed while a save is on its way', async () => {
    let answer!: (s: AppSettings) => void;
    patch.and.returnValue(new Promise<AppSettings>((resolve) => (answer = resolve)));
    type('org_name', 'First');
    type('division', 'Operations');
    const saving = draft.save();
    type('org_name', 'Second');
    answer({ ...APP_SETTINGS, org_name: 'First', division: 'Operations' });
    await saving;
    fixture.detectChanges();
    expect(field('org_name').value).toBe('Second');
    expect(draft.changed()).toEqual(['org_name']);
  });

  it('sends both ticket names together, and refuses an empty name', async () => {
    draft.setLine('interaction', 'Visits');
    expect(await draft.save()).toBeTrue();
    expect(patch).toHaveBeenCalledOnceWith({ dataset_labels: { interaction: 'Visits', incident: 'Incidents' } });
    draft.setLine('incident', ' ');
    expect(await draft.save()).toBeFalse();
    expect(draft.errors()).toEqual({ incident: "This can't be empty." });
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('says why a save was refused that is not about one field', async () => {
    patch.and.rejectWith({ error: { detail: 'Pick a different default profile' } });
    type('banner', 'x');
    expect(await draft.save()).toBeFalse();
    expect(draft.failed()).toBe('Pick a different default profile');
    expect(draft.changed()).toEqual(['banner']);
  });

  it('offers Remove only for an uploaded logo', async () => {
    const buttons = (): string[] => Array.from(el().querySelectorAll('.logo button')).map((b) => b.textContent!.trim());
    expect(buttons()).toEqual(['Upload']);
    hasLogo.set(true); // the one that comes with the app: nothing to remove
    fixture.detectChanges();
    expect(buttons()).toEqual(['Replace']);
    draft.accept({ ...APP_SETTINGS, logo_uploaded: true });
    fixture.detectChanges();
    expect(buttons()).toEqual(['Replace', 'Remove']);

    const ask = spyOn(window, 'confirm').and.returnValue(false);
    const remove = el().querySelector<HTMLButtonElement>('.logo-remove')!;
    remove.click();
    expect(removeLogo).not.toHaveBeenCalled();
    ask.and.returnValue(true);
    removeLogo.and.rejectWith({ error: { detail: 'There is no uploaded logo to remove' } });
    remove.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(removeLogo).toHaveBeenCalledTimes(1);
    expect(el().querySelector('[role=alert]')?.textContent).toContain('There is no uploaded logo to remove');
  });

  it('uploads a chosen logo', async () => {
    const files = new DataTransfer();
    const logo = new File(['x'], 'logo.png', { type: 'image/png' });
    files.items.add(logo);
    field('logo').files = files.files;
    field('logo').dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(replaceLogo).toHaveBeenCalledOnceWith(logo);
    expect(draft.saved()?.logo_uploaded).toBeTrue();
  });
});
