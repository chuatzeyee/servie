import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { OrgLogoComponent } from './org-logo.component';
import { OrgProfileService } from './org-profile.service';

describe('OrgLogoComponent', () => {
  it('hides a logo that does not load, until there is another one', () => {
    const url = signal('data:image/png,one');
    TestBed.configureTestingModule({
      providers: [{ provide: OrgProfileService, useValue: { profile: signal({ has_logo: true }), logoUrl: () => url() } }],
    });
    const fixture = TestBed.createComponent(OrgLogoComponent);
    fixture.detectChanges();
    const img = (): HTMLImageElement | null => (fixture.nativeElement as HTMLElement).querySelector('img');
    img()!.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(img()).toBeNull();
    url.set('data:image/png,two');
    fixture.detectChanges();
    expect(img()).not.toBeNull();
  });
});
