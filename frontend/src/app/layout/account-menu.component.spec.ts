import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { User } from '../core/models';
import { AccountMenuComponent } from './account-menu.component';

const BASE: User = {
  id: 1,
  email: 'me@example.com',
  full_name: 'Maria Santos',
  role: 'admin',
  title: '',
  status: 'active',
};

describe('AccountMenuComponent (identity row)', () => {
  let fixture: ComponentFixture<AccountMenuComponent>;

  function create(user: User): HTMLElement {
    TestBed.configureTestingModule({
      imports: [AccountMenuComponent],
      providers: [provideRouter([]), { provide: AuthService, useValue: { user: signal(user), logout: () => undefined } }],
    });
    fixture = TestBed.createComponent(AccountMenuComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows the job title, never the legacy role', () => {
    const el = create({ ...BASE, job_title: 'Head of IT' });
    expect(el.querySelector('.who .role')?.textContent?.trim()).toBe('Head of IT');
    expect(el.textContent).not.toContain('admin');
  });

  it('shows no second line without a job title', () => {
    const el = create({ ...BASE, job_title: null });
    expect(el.querySelector('.who .role')).toBeNull();
    expect(el.textContent).not.toContain('admin');
  });
});
