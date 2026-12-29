import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of } from 'rxjs';
import { ApiService } from '@app/core/api.service';
import { RegisterPage } from './register.page';

describe('the address, as it is typed', () => {
  it('is asked about once typing stops, and only the last answer counts', fakeAsync(() => {
    const answers = new Map<string, Subject<{ available: boolean; message: string | null }>>();
    const account = { email: 'ada@example.com', name: 'Ada', organisations: [], may_register: true, why_not: null };
    const get = jasmine.createSpy('get').and.callFake((path: string) => {
      if (path === '/organisations') return of(account);
      const answer = new Subject<{ available: boolean; message: string | null }>();
      answers.set(path.split('/').pop()!, answer);
      return answer;
    });
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ApiService, useValue: { get } }] });
    const fixture = TestBed.createComponent(RegisterPage);
    tick();
    fixture.detectChanges();
    tick();
    const page = fixture.nativeElement as HTMLElement;
    const type = (id: string, text: string) => {
      const input = page.querySelector<HTMLInputElement>(`#${id}`)!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      tick();
    };
    const state = () => (fixture.detectChanges(), page.querySelector('#address-state')!.textContent!.trim());
    const give = (address: string, answer: { available: boolean; message: string | null }) => {
      answers.get(address)!.next(answer);
      answers.get(address)!.complete();
      tick();
    };

    type('name', 'North');
    type('name', 'Northwind');
    expect(state()).toBe('Checking');
    tick(350);
    expect([...answers.keys()]).toEqual(['northwind']);

    type('address', 'Harbour');
    tick(350);
    give('harbour', { available: false, message: 'This address is taken. Choose another' });
    give('northwind', { available: true, message: null }); // late: the field says something else by now
    expect(state()).toBe('This address is taken. Choose another.');

    type('name', 'Northwind Traders'); // an address that was chosen stays
    expect(page.querySelector<HTMLInputElement>('#address')!.value).toBe('harbour');
    type('address', 'a');
    expect(state()).toContain('Use 3 to 32');
    tick(350);
    expect(answers.size).toBe(2);
  }));
});
