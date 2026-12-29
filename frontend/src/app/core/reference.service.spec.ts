import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Network, Reference, TaskCategory } from './models';
import { ReferenceService } from './reference.service';

const CORPORATE: Network = { key: 'corporate', name: 'Corporate', colour: 'green', classification: '', sort: 0 };
const GUEST: Network = { key: 'guest', name: 'Visitors', colour: 'amber', classification: '', sort: 1 };

const PROJECTS: TaskCategory = { key: 'projects', name: 'Big projects', sort: 0 };

describe('ReferenceService', () => {
  let http: HttpTestingController;
  let svc: ReferenceService;
  const lists = (...networks: Network[]): { success: boolean; data: Reference; error: null } =>
    ({ success: true, data: { networks, sites: [], categories: [] }, error: null });

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    svc = TestBed.inject(ReferenceService);
  });
  afterEach(() => http.verify());

  it('shows the key, uncoloured, until the list has loaded', async () => {
    expect(svc.loaded()).toBeFalse();
    expect(svc.networks()).toEqual([]);
    expect(svc.networkName('guest')).toBe('guest');
    expect(svc.networkStamp('guest')).toBe('stamp');
    const done = svc.load();
    http.expectOne('/api/reference').flush(lists(CORPORATE, GUEST));
    await done;
    expect(svc.loaded()).toBeTrue();
    expect(svc.networkName('guest')).toBe('Visitors');
    expect(svc.networkStamp('guest')).toBe('stamp stamp-amber');
    expect(svc.sites()).toEqual([]);
    expect(svc.categories()).toEqual([]);
  });

  it('shows a key it does not know as it is', async () => {
    const done = svc.load();
    http.expectOne('/api/reference').flush(lists(CORPORATE));
    await done;
    expect(svc.networkName('old-lab')).toBe('old-lab');
    expect(svc.networkStamp('old-lab')).toBe('stamp');
  });

  it('names a category once it knows, and an unlisted one by its key', async () => {
    expect(svc.categoryName('projects')).toBe('');
    let done = svc.load();
    http.expectOne('/api/reference').error(new ProgressEvent('error'));
    await done;
    expect(svc.categoryName('projects')).withContext('it could not be read').toBe('projects');
    done = svc.load();
    http.expectOne('/api/reference').flush({ success: true, data: { networks: [], sites: [], categories: [PROJECTS] }, error: null });
    await done;
    expect(svc.categoryName('projects')).toBe('Big projects');
    expect(svc.categoryName('old-lab')).toBe('old-lab');
    expect(svc.categoryName('')).toBe('');
  });

  it('keeps the last lists when a later read fails, and says so until one works', async () => {
    let done = svc.load();
    http.expectOne('/api/reference').flush(lists(CORPORATE));
    await done;
    done = svc.load();
    http.expectOne('/api/reference').error(new ProgressEvent('error'));
    await done;
    expect(svc.failed()).toBeTrue();
    expect(svc.networks()).toEqual([CORPORATE]);
    done = svc.load();
    http.expectOne('/api/reference').flush(lists(GUEST));
    await done;
    expect(svc.failed()).toBeFalse();
  });

  it('keeps the newer of two overlapping answers', async () => {
    const loads = [svc.load(), svc.load()];
    const [older, newer] = http.match('/api/reference');
    newer.flush(lists(GUEST));
    older.flush(lists(CORPORATE));
    await Promise.all(loads);
    expect(svc.networks()).toEqual([GUEST]);
  });

  it('reads the lists again after each change', async () => {
    const changes: [() => Promise<unknown>, string, string][] = [
      [() => svc.add('networks', { name: 'Visitors', colour: 'amber', classification: '' }), 'POST', '/api/reference/networks'],
      [() => svc.update('networks', 'guest', { sort: 0 }), 'PATCH', '/api/reference/networks/guest'],
      [() => svc.remove('networks', 'guest'), 'DELETE', '/api/reference/networks/guest'],
      [() => svc.remove('categories', 'projects'), 'DELETE', '/api/reference/categories/projects'],
      [() => svc.update('sites', 'north', { name: 'Far north' }), 'PATCH', '/api/reference/sites/north'],
    ];
    for (const [change, method, url] of changes) {
      const done = change();
      const req = http.expectOne(url);
      expect(req.request.method).toBe(method);
      req.flush({ success: true, data: GUEST, error: null });
      await Promise.resolve();
      await Promise.resolve();
      http.expectOne('/api/reference').flush(lists(GUEST));
      await done;
    }
  });
});
