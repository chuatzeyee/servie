import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from '@app/core/auth.service';
import { authInterceptor } from '@app/core/auth.interceptor';
import { User } from '@app/core/models';
import { keeper } from '@servie/session/keeper';
import { KEYS } from '@servie/session/keys';
import { loadedAt } from '@servie/session/place';

const ADA = { id: 1, email: 'ada@example.com', full_name: 'Ada Lim', status: 'active', access: { admin: { level: 'manage' } } } as unknown as User;
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('signing in to an organisation of Servie', () => {
  let http: HttpTestingController;
  let auth: AuthService;
  let router: Router;

  beforeEach(() => {
    for (const [name, content] of [['servie-project', 'https://project.example.com/'], ['servie-key', 'sb_publishable_test']]) {
      document.head.append(Object.assign(document.createElement('meta'), { name, content, className: 'for-the-test' }));
    }
    loadedAt('#/o/northwind/tickets?tab=2');
    sessionStorage.setItem(KEYS.refreshToken, 'refresh-0');
    spyOn(keeper(), 'accessToken').and.resolveTo('access-1');
  });

  afterEach(() => {
    http.verify();
    keeper().forget();
    loadedAt(null);
    document.querySelectorAll('.for-the-test').forEach((meta) => meta.remove());
  });

  function start(): void {
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    spyOn(router, 'navigate').and.resolveTo(true);
  }

  async function request(path: string): Promise<TestRequest> {
    await settle();
    return http.expectOne(`https://project.example.com/functions/v1/servie/api${path}`);
  }
  const refuse = (sent: TestRequest, status: number, detail: string) => sent.flush({ detail }, { status, statusText: 'No' });

  async function letIn(): Promise<void> {
    start();
    const reading = auth.refresh();
    (await request('/users/me')).flush({ data: ADA });
    await reading;
  }

  it('asks the function who somebody is there, with the token and the organisation\'s address', async () => {
    start();
    const reading = auth.refresh();
    const sent = await request('/users/me');
    expect(sent.request.headers.get('Authorization')).toBe('Bearer access-1');
    expect(sent.request.headers.get('X-Servie-Org')).toBe('northwind');
    sent.flush({ data: ADA });
    await reading;
    expect(auth.user()).toEqual(ADA);
    expect(auth.can('admin', 'manage')).toBeTrue();
    expect(auth.can('tickets')).toBeFalse();
    expect(auth.refusal()).toBeNull();
  });

  it('goes on to the page that was asked for', async () => {
    await letIn();
    auth.goOn();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/tickets?tab=2');
  });

  it('says why nobody is let in, and keeps the sign-in for the next try', async () => {
    start();
    for (const [status, detail, kind] of [
      [403, 'This account is not in that organisation', 'not-added'],
      [401, 'Account not active', 'inactive'],
      [503, 'Servie is paused until 1 January 2027', 'paused'],
      [500, 'Internal Server Error', 'unreachable'],
    ] as const) {
      const reading = auth.refresh();
      refuse(await request('/users/me'), status, detail);
      await reading;
      expect(auth.refusal()?.kind).withContext(detail).toBe(kind);
      expect(keeper().signedIn).toBeTrue();
    }
  });

  it('tries once more with a new token, and signs nobody out for it', async () => {
    await letIn();
    spyOn(keeper(), 'renewed').and.resolveTo('access-2');
    const got = jasmine.createSpy('got');
    TestBed.inject(HttpClient).get('/api/tasks').subscribe(got);
    refuse(await request('/tasks'), 401, 'Invalid or expired token');
    const again = await request('/tasks');
    expect(again.request.headers.get('Authorization')).toBe('Bearer access-2');
    again.flush({ data: [] });
    expect(got).toHaveBeenCalled();
    expect(auth.user()).toEqual(ADA);
  });

  it('goes to the door when the session is over, and back to the same page after it', async () => {
    await letIn();
    spyOnProperty(router, 'url').and.returnValue('/board?mine=1');
    spyOn(keeper(), 'renewed').and.resolveTo(null);
    const begin = spyOn(keeper(), 'begin').and.resolveTo();
    TestBed.inject(HttpClient).get('/api/tasks').subscribe({ error: () => undefined });
    refuse(await request('/tasks'), 401, 'Invalid or expired token');
    await settle();
    expect(auth.user()).toBeNull();
    expect(auth.refusal()).toEqual({ kind: 'signed-out' });
    expect(keeper().signedIn).toBeFalse();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/login');
    await auth.signIn();
    expect(begin).toHaveBeenCalledWith({ address: 'northwind', path: '/board?mine=1' }, {});
  });

  it('stops at the pause for everybody who is inside', async () => {
    await letIn();
    TestBed.inject(HttpClient).get('/api/tasks').subscribe({ error: () => undefined });
    refuse(await request('/tasks'), 503, 'Servie is paused until 1 January 2027');
    expect(auth.refusal()).toEqual({ kind: 'paused', until: '1 January 2027' });
    expect(keeper().signedIn).toBeTrue();
  });

  it('asks again when the gateway answered for a worker that ended, for what can do no harm twice', fakeAsync(() => {
    start();
    const later = (path: string, ms = 0): TestRequest => (tick(ms), http.expectOne(`https://project.example.com/functions/v1/servie/api${path}`));
    const got = jasmine.createSpy('got'), failed = jasmine.createSpy('failed');
    const client = TestBed.inject(HttpClient);
    client.post('/api/tickets/reclassify', {}).subscribe(got);
    later('/tickets/reclassify').flush({ code: 'WORKER_LIMIT' }, { status: 546, statusText: 'No' });
    later('/tickets/reclassify', 600).flush({ data: 1 });
    expect(got).toHaveBeenCalledOnceWith({ data: 1 });

    client.get('/api/tasks').subscribe({ error: failed });
    for (const wait of [0, 600, 2_500]) later('/tasks', wait).flush('', { status: 546, statusText: 'No' });
    expect(failed).toHaveBeenCalledTimes(1);

    client.post('/api/tasks', {}).subscribe({ error: failed }); // it may have been made
    later('/tasks').flush('', { status: 546, statusText: 'No' });
    client.get('/api/leave').subscribe({ error: failed }); // the function's own word
    later('/leave').flush({ detail: 'Servie is paused until 1 January 2027' }, { status: 503, statusText: 'No' });
    tick(5_000);
    expect(failed).toHaveBeenCalledTimes(3);
  }));

  it('leaves the public pages open to anybody, signed in or not', async () => {
    start();
    TestBed.inject(HttpClient).post('/api/intake', {}).subscribe();
    const sent = await request('/intake');
    expect(sent.request.headers.has('Authorization')).toBeFalse();
    expect(sent.request.headers.get('X-Servie-Org')).toBe('northwind');
    sent.flush({ data: null });
    TestBed.inject(HttpClient).get('/api/intake').subscribe(); // the team's inbox, at the same address
    const inbox = await request('/intake');
    expect(inbox.request.headers.get('Authorization')).toBe('Bearer access-1');
    inbox.flush({ data: [] });
  });

  it('views as somebody else with that token only, and comes back to itself', async () => {
    await letIn();
    const starting = auth.startViewAs(7);
    (await request('/access/view-as/7')).flush({ data: { access_token: 'theirs', user: { ...ADA, id: 7 } } });
    await starting;
    expect(auth.viewingAs()).toBeTrue();
    TestBed.inject(HttpClient).get('/api/tasks').subscribe();
    const seen = await request('/tasks');
    expect(seen.request.headers.get('Authorization')).toBe('Bearer theirs');
    seen.flush({ data: [] });

    const ending = auth.endViewAs();
    const me = await request('/users/me');
    expect(me.request.headers.get('Authorization')).toBe('Bearer access-1');
    me.flush({ data: ADA });
    const ended = await request('/access/view-as/end');
    expect(ended.request.body).toEqual({ target_id: 7 });
    ended.flush({ data: null });
    await ending;
    expect(auth.viewingAs()).toBeFalse();
    expect(sessionStorage.getItem(KEYS.viewing)).toBeNull();
  });

  it('takes a "View as" session of another organisation for none', () => {
    sessionStorage.setItem(KEYS.viewing, JSON.stringify({ address: 'harbour', token: 'theirs' }));
    start();
    expect(auth.viewingAs()).toBeFalse();
  });
});
