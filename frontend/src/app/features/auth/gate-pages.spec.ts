import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { OrgProfile, OrgProfileService } from '../../core/org-profile.service';
import { RequestFormComponent } from '../requests/request-form.component';
import { LoginComponent } from './login.component';
import { RegisterComponent } from './register.component';

const PROFILE: OrgProfile = {
  name: 'Northwind', short_name: 'Tech', division: 'Operations', email_label: 'Staff email', title_label: 'Position', approver: 'an administrator', banner: '', email_domains: ['example.com', 'example.org'], timezone: 'UTC', fy_start_month: 1, example_location: 'Hall', example_request: 'Move a desk', request_audience: 'staff and guests', has_logo: true, setup_needed: false,
};

describe('Signed-out pages', () => {
  function create<T>(type: new () => T, profile: OrgProfile): ComponentFixture<T> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: {} },
        { provide: ApiService, useValue: {} },
        {
          provide: OrgProfileService,
          useValue: { profile: signal(profile), emailPlaceholder: signal('you@example.com'), logoUrl: (t: string) => `data:image/png;theme=${t},` },
        },
      ],
    });
    const fixture = TestBed.createComponent(type);
    fixture.detectChanges();
    return fixture;
  }
  const text = (f: ComponentFixture<unknown>): string => (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');

  it('words the email field as the organisation does and shows its logo', () => {
    const f = create(LoginComponent, PROFILE);
    expect(text(f)).toContain('Staff email');
    expect(f.nativeElement.querySelector('img').getAttribute('alt')).toBe('Northwind');
    expect(f.nativeElement.querySelector('#email').placeholder).toBe('you@example.com');
  });

  it('shows no picture without a logo', () => {
    const f = create(LoginComponent, { ...PROFILE, has_logo: false });
    expect(f.nativeElement.querySelector('img')).toBeNull();
    expect(text(f)).toContain('SVCLand');
  });

  it('names whoever approves an account, and the field for a title, as the organisation does', () => {
    const f = create(RegisterComponent, { ...PROFILE, approver: 'the desk manager', title_label: 'Rank' });
    expect(text(f)).toContain('Rank');
    f.componentInstance.done.set(true);
    f.detectChanges();
    expect(text(f)).toContain('pending approval by the desk manager.');
  });

  it('asks for the same field by the same name when it is missing', async () => {
    const f = create(RegisterComponent, PROFILE);
    expect(text(f)).toContain('Staff email');
    await f.componentInstance.submit();
    f.detectChanges();
    expect(text(f)).toContain('Please fill in your full name, Staff email and a password.');
  });

  it('says whose requests the form takes, and nothing about it without a division', () => {
    expect(text(create(RequestFormComponent, PROFILE))).toContain(
      "For Operations staff and guests. You don't need an account. The Tech team looks at every request.",
    );
    TestBed.resetTestingModule();
    const plain = text(create(RequestFormComponent, { ...PROFILE, division: '' }));
    expect(plain).toMatch(/Send an IT request ?You don't need an account\. The Tech team looks at every request\./);
    expect(plain).not.toContain('staff');
  });

  it('shows the organisation banner above the card, only when one is set', () => {
    for (const page of [LoginComponent, RegisterComponent, RequestFormComponent] as (new () => unknown)[]) {
      TestBed.resetTestingModule();
      expect(create(page, PROFILE).nativeElement.querySelector('.org-banner')).withContext(page.name).toBeNull();
      TestBed.resetTestingModule();
      const el = create(page, { ...PROFILE, banner: 'INTERNAL' }).nativeElement as HTMLElement;
      el.scrollIntoView(); // the banner sticks to the top of a page left scrolled by an earlier spec
      const banner = el.querySelector('.org-banner');
      expect(banner?.textContent).withContext(page.name).toBe('INTERNAL');
      expect(banner!.getBoundingClientRect().bottom).toBeLessThanOrEqual(el.querySelector('.gate')!.getBoundingClientRect().top);
    }
  });

  it('says which addresses can register', () => {
    expect(text(create(RegisterComponent, PROFILE))).toContain(
      'Restricted to @example.com and @example.org addresses. Admin approval required.',
    );
  });

  it('says only that approval is needed when any address can register', () => {
    const f = create(RegisterComponent, { ...PROFILE, email_domains: [] });
    expect(text(f)).toContain('Admin approval required.');
    expect(text(f)).not.toContain('Restricted to');
  });
});
