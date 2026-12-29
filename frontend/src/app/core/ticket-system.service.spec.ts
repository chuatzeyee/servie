import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from './auth.service';
import { TicketSystem, User } from './models';
import { TicketSystemService } from './ticket-system.service';

describe('TicketSystemService', () => {
  const user = signal<Partial<User> | null>(null);
  const is = (over: Partial<TicketSystem>) => user.set({ ticket_system: { name: '', url: '', direct_upload: false, ...over } });
  let svc: TicketSystemService;

  beforeEach(() => {
    user.set(null);
    TestBed.configureTestingModule({ providers: [{ provide: AuthService, useValue: { user } }] });
    svc = TestBed.inject(TicketSystemService);
  });

  it('is named only once it has a name', () => {
    expect([svc.name(), svc.exports()]).toEqual(['the ticket system', 'ticket exports']);
    is({ name: 'Deskpro' });
    expect([svc.name(), svc.exports()]).toEqual(['Deskpro', 'Deskpro exports']);
  });

  it('gives the origin of its address, and none for an empty or broken one', () => {
    is({ url: 'https://desk.example.com/help' });
    expect(svc.origin()).toBe('https://desk.example.com');
    is({ url: 'nonsense' });
    expect(svc.origin()).toBe('');
    is({});
    expect(svc.origin()).toBe('');
  });

  it('offers the ServiceNow button only for a ServiceNow with an address', () => {
    is({ name: 'ServiceNow' });
    expect(svc.hasButton()).toBeFalse();
    is({ name: 'Zendesk', url: 'https://desk.example.com' });
    expect(svc.hasButton()).toBeFalse();
    is({ name: 'ServiceNow', url: 'https://desk.example.com' });
    expect(svc.hasButton()).toBeTrue();
    is({ name: 'The desk', url: 'https://servicenow.example.com' });
    expect(svc.hasButton()).toBeTrue();
  });
});
