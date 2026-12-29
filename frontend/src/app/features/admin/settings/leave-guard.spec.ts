import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { guardWhileOpen } from './leave-guard';

let mayLeave = false;
let release: () => void;

@Component({ standalone: true, template: '' })
class PageComponent {
  constructor() {
    release = guardWhileOpen(inject(ActivatedRoute).routeConfig!, () => mayLeave);
  }
}

describe('guardWhileOpen', () => {
  it('asks for another page and for another tab, until it is released', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'admin', component: PageComponent }, { path: 'home', children: [] }])] });
    const harness = await RouterTestingHarness.create('/admin?tab=settings');
    const router = TestBed.inject(Router);
    mayLeave = false;
    await router.navigateByUrl('/home');
    expect(router.url).toBe('/admin?tab=settings');
    await router.navigate([], { queryParams: { tab: 'people' } });
    expect(router.url).toBe('/admin?tab=settings');
    mayLeave = true;
    await router.navigateByUrl('/admin?tab=people');
    expect(router.url).toBe('/admin?tab=people');
    mayLeave = false;
    release();
    await router.navigateByUrl('/home');
    expect(router.url).toBe('/home');
    expect(harness).toBeTruthy();
  });
});
