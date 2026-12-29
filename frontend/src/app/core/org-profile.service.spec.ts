import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { ORG_PROFILE_KEY, OrgProfile, OrgProfileService, PROFILE_INIT_TIMEOUT_MS, initOrgProfile } from './org-profile.service';

const NORTHWIND: OrgProfile = {
  name: 'Northwind', short_name: 'Tech', division: 'Operations', email_label: 'Work email', title_label: 'Position', approver: 'an administrator', banner: 'INTERNAL', email_domains: ['example.com', 'example.org'],
  timezone: 'Asia/Tokyo', fy_start_month: 4, example_location: 'Hall', example_request: 'Move a desk', request_audience: 'staff', has_logo: true, setup_needed: false,
};

describe('OrgProfileService', () => {
  let http: HttpTestingController;

  function create(): OrgProfileService {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(OrgProfileService);
  }
  const answer = (p: OrgProfile): void => http.expectOne('/api/profile').flush({ success: true, data: p, error: null });

  beforeEach(() => localStorage.removeItem(ORG_PROFILE_KEY));
  afterEach(() => {
    http.verify();
    localStorage.removeItem(ORG_PROFILE_KEY);
  });

  it('starts with neutral values, then holds what the server sends', async () => {
    const svc = create();
    expect(svc.profile().short_name).toBe('IT');
    expect(svc.emailPlaceholder()).toBe('you@example.com');
    const done = svc.load();
    answer({ ...NORTHWIND, email_domains: ['northwind.example'] });
    await done;
    expect(svc.profile().name).toBe('Northwind');
    expect(svc.emailPlaceholder()).toBe('you@northwind.example');
  });

  it('keeps what it has when the server does not answer', async () => {
    const svc = create();
    const done = svc.load();
    http.expectOne('/api/profile').error(new ProgressEvent('error'));
    await done;
    expect(svc.profile().short_name).toBe('IT');
  });

  it('remembers the profile, so the next visit starts with the right names', async () => {
    const svc = create();
    const done = svc.load();
    answer(NORTHWIND);
    await done;
    TestBed.resetTestingModule();
    expect(create().profile()).toEqual(NORTHWIND);
  });

  it('asks the server again whether a new installation is still to be set up', async () => {
    localStorage.setItem(ORG_PROFILE_KEY, JSON.stringify({ ...NORTHWIND, setup_needed: true }));
    const svc = create();
    expect(svc.profile().setup_needed).toBeFalse();
    expect(svc.known).toBeFalse(); // so the first page waits for the answer
  });

  it('ignores a stored value it cannot read', () => {
    localStorage.setItem(ORG_PROFILE_KEY, '{"name":');
    expect(create().profile().short_name).toBe('IT');
    TestBed.resetTestingModule();
    localStorage.setItem(ORG_PROFILE_KEY, '{"name":"Old shape"}');
    expect(create().profile().short_name).toBe('IT');
    TestBed.resetTestingModule();
    // stored before a field was added: the rest still counts, the new field is never blank
    localStorage.setItem(ORG_PROFILE_KEY, '{"name":"Northwind","short_name":"Tech","email_domains":[]}');
    expect(create().profile()).toEqual(jasmine.objectContaining({ short_name: 'Tech', email_label: 'Work email', division: '' }));
  });

  it('waits for the server when the stored profile lacks the time zone and year, and keeps its names meanwhile', fakeAsync(() => {
    const { timezone, fy_start_month, ...older } = NORTHWIND;
    for (const part of [older, { ...older, timezone }, { ...older, fy_start_month }]) {
      localStorage.setItem(ORG_PROFILE_KEY, JSON.stringify(part));
      const svc = create();
      expect(svc.known).toBeFalse();
      expect(svc.profile().name).toBe('Northwind');
      let started = false;
      void initOrgProfile(svc)().then(() => (started = true));
      flushMicrotasks();
      expect(started).toBeFalse();
      answer(NORTHWIND);
      flushMicrotasks();
      expect(started).toBeTrue();
      expect(svc.profile()).toEqual(NORTHWIND);
      tick(PROFILE_INIT_TIMEOUT_MS);
      TestBed.resetTestingModule();
      expect(create().known).toBeTrue(); // the next visit starts with it
      TestBed.resetTestingModule();
    }
    create();
  }));

  it('keeps the newer of two overlapping answers', async () => {
    const svc = create();
    const loads = [svc.load(), svc.load()];
    const [older, newer] = http.match('/api/profile');
    newer.flush({ success: true, data: { ...NORTHWIND, name: 'New' }, error: null });
    older.flush({ success: true, data: { ...NORTHWIND, name: 'Old' }, error: null });
    await Promise.all(loads);
    expect(svc.profile().name).toBe('New');
  });

  it('gives a new logo a new address', async () => {
    const svc = create();
    const before = svc.logoUrl('light');
    expect(before).toContain('theme=light');
    const done = svc.replaceLogo(new Blob(['x'], { type: 'image/png' }));
    const put = http.expectOne('/api/profile/logo');
    expect(put.request.method).toBe('PUT');
    put.flush({ success: true, data: { has_logo: true }, error: null });
    await Promise.resolve();
    await Promise.resolve();
    answer(NORTHWIND);
    await done;
    expect(svc.logoUrl('light')).not.toBe(before);
  });

  it('removes the logo and reads the profile again', async () => {
    const svc = create();
    const done = svc.removeLogo();
    const del = http.expectOne('/api/profile/logo');
    expect(del.request.method).toBe('DELETE');
    del.flush({ success: true, data: { has_logo: false }, error: null });
    await Promise.resolve();
    await Promise.resolve();
    answer({ ...NORTHWIND, has_logo: false });
    await done;
    expect(svc.profile().has_logo).toBeFalse();
  });

  it('holds app start for the first load only, and never for long', fakeAsync(() => {
    const svc = create();
    let started = false;
    void initOrgProfile(svc)().then(() => (started = true));
    tick(PROFILE_INIT_TIMEOUT_MS - 1);
    expect(started).toBeFalse();
    tick(1);
    expect(started).toBeTrue();
    answer(NORTHWIND);
    flushMicrotasks();

    started = false;
    void initOrgProfile(svc)().then(() => (started = true));
    flushMicrotasks();
    expect(started).toBeTrue();
    answer(NORTHWIND);
    flushMicrotasks();
  }));
});
