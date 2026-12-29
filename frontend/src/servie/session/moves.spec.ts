import { BrowserPlatformLocation, Location, LocationStrategy, PlatformLocation } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { providePlace, reloadBetweenPlaces } from './moves';
import { loadedAt } from './place';

describe('moving between places', () => {
  const before = location.href;
  afterEach(() => {
    loadedAt(null);
    history.replaceState(null, '', before);
  });

  it('shows the router the path inside the organisation, and the browser the whole one', () => {
    loadedAt('#/o/northwind/board');
    history.replaceState(null, '', '#/o/northwind/board?mine=1');
    // the browser's own address, where Angular's tests have a pretended one
    TestBed.configureTestingModule({ providers: [providePlace(), { provide: PlatformLocation, useExisting: BrowserPlatformLocation }] });
    const at = TestBed.inject(Location);
    expect(at.path()).toBe('/board?mine=1');
    at.go('/tickets', 'tab=2');
    expect(location.hash).toBe('#/o/northwind/tickets?tab=2');
    expect(at.path()).toBe('/tickets?tab=2');
    expect(TestBed.inject(LocationStrategy).prepareExternalUrl('/leave')).toBe('#/o/northwind/leave');
  });

  it('leaves the addresses outside an organisation alone', () => {
    loadedAt('#/register');
    TestBed.configureTestingModule({ providers: [providePlace()] });
    expect(TestBed.inject(LocationStrategy).prepareExternalUrl('/organisations')).toBe('#/organisations');
  });

  /** A window that only tells what happens to it. */
  function view(hash: string) {
    const target = new EventTarget();
    const reload = jasmine.createSpy('reload');
    return Object.assign(target, { location: { hash, reload } }) as unknown as Window & { location: { reload: jasmine.Spy } };
  }

  it('loads the page again when the address becomes another place\'s, before the router hears of it', () => {
    loadedAt('#/o/northwind/board');
    const page = view('#/o/harbour/board');
    const router = jasmine.createSpy('router');
    reloadBetweenPlaces(page);
    page.addEventListener('popstate', router);
    page.dispatchEvent(new Event('popstate'));
    expect(page.location.reload).toHaveBeenCalledTimes(1);
    expect(router).not.toHaveBeenCalled();
  });

  it('leaves a change inside the place to the router', () => {
    loadedAt('#/o/northwind/board');
    const page = view('#/o/northwind/tickets');
    const router = jasmine.createSpy('router');
    reloadBetweenPlaces(page);
    page.addEventListener('popstate', router);
    page.dispatchEvent(new Event('popstate'));
    expect(page.location.reload).not.toHaveBeenCalled();
    expect(router).toHaveBeenCalled();
  });
});
