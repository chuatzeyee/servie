import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { AuthService } from '../../core/auth.service';
import { AssetTemplate, Network } from '../../core/models';
import { NewAssetSheetComponent, TemplateSheetComponent } from './inventory-sheets.component';

const CORPORATE: Network = { key: 'corporate', name: 'Corporate', colour: 'green', classification: '', sort: 0 };
const GUEST: Network = { key: 'guest', name: 'Visitors', colour: 'amber', classification: '', sort: 1 };
const TEMPLATE: AssetTemplate = {
  id: 7, name: 'Laptop', network: 'guest', asset_type: 'laptop', model: '', os: '', notes: '', is_project_template: false, project_name: '',
};

describe('the network field of the asset and template sheets', () => {
  let http: HttpTestingController;
  let isAdmin: boolean;

  beforeEach(() => {
    isAdmin = false;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([]),
        { provide: AuthService, useValue: { user: () => null, can: (m: string, l: string) => isAdmin && m === 'admin' && l === 'manage' } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  async function settle<T>(f: ComponentFixture<T>): Promise<HTMLElement> {
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }
  const answer = (...networks: Network[]): void =>
    http.expectOne('/api/reference').flush({ success: true, data: { networks, sites: [], categories: [] }, error: null });
  const select = (el: HTMLElement, id: string): HTMLSelectElement => el.querySelector<HTMLSelectElement>(`#${id}`)!;
  const primary = (el: HTMLElement): HTMLButtonElement => el.querySelector<HTMLButtonElement>('.sheet-foot .btn-primary')!;
  const texts = (s: HTMLSelectElement): string[] => Array.from(s.options).map((o) => o.text.trim());

  it('starts a new asset on the first network, even when the list arrives late', async () => {
    const f = TestBed.createComponent(NewAssetSheetComponent);
    f.componentInstance.d.inventory_number = 'PC-1';
    let el = await settle(f);
    expect(primary(el).disabled).toBeTrue();
    answer(CORPORATE, GUEST);
    el = await settle(f);
    expect(texts(select(el, 'a-net'))).toEqual(['Corporate', 'Visitors']);
    expect(select(el, 'a-net').value).toBe('corporate');
    expect(primary(el).disabled).toBeFalse();
    primary(el).click();
    const post = http.expectOne('/api/inventory/assets');
    expect(post.request.body.network).toBe('corporate');
    post.flush({ success: true, data: null, error: null });
  });

  it('sends the network that was picked', async () => {
    const f = TestBed.createComponent(NewAssetSheetComponent);
    f.componentInstance.d.inventory_number = 'PC-1';
    await settle(f);
    answer(CORPORATE, GUEST);
    const el = await settle(f);
    select(el, 'a-net').value = 'guest';
    select(el, 'a-net').dispatchEvent(new Event('change'));
    await settle(f);
    primary(el).click();
    const post = http.expectOne('/api/inventory/assets');
    expect(post.request.body.network).toBe('guest');
    post.flush({ success: true, data: null, error: null });
  });

  it('keeps the network of a template it edits, by its key while the list is not there', async () => {
    const f = TestBed.createComponent(TemplateSheetComponent);
    f.componentRef.setInput('template', TEMPLATE);
    let el = await settle(f);
    expect(select(el, 't-net').value).toBe('guest');
    expect(texts(select(el, 't-net'))).toEqual(['guest']);
    answer(CORPORATE, GUEST);
    el = await settle(f);
    expect(select(el, 't-net').value).toBe('guest');
    expect(texts(select(el, 't-net'))).toEqual(['Corporate', 'Visitors']);
  });

  it('keeps a network that the loaded list does not have', async () => {
    const f = TestBed.createComponent(TemplateSheetComponent);
    f.componentRef.setInput('template', { ...TEMPLATE, network: 'old-lab' });
    await settle(f);
    answer(CORPORATE, GUEST);
    const el = await settle(f);
    expect(texts(select(el, 't-net'))).toEqual(['Corporate', 'Visitors', 'old-lab']);
    expect(select(el, 't-net').value).toBe('old-lab');
    primary(el).click();
    const put = http.expectOne('/api/inventory/templates/7');
    expect(put.request.body.network).toBe('old-lab');
    put.flush({ success: true, data: null, error: null });
  });

  it('says that a network must be added first, with a link only for who may open Admin', async () => {
    for (isAdmin of [false, true]) {
      const f = TestBed.createComponent(NewAssetSheetComponent);
      f.componentInstance.d.inventory_number = 'PC-1';
      await settle(f);
      answer();
      const el = await settle(f);
      expect(select(el, 'a-net')).toBeNull();
      expect(el.querySelector('app-list-field')!.textContent).toContain('A network must be added in Admin first.');
      expect(el.querySelector('app-list-field a')?.getAttribute('href') ?? null).toBe(isAdmin ? '/admin?tab=lists' : null);
      expect(primary(el).disabled).toBeTrue();
    }
  });

  it('offers another try when the list cannot be read, and never calls it empty', async () => {
    const f = TestBed.createComponent(NewAssetSheetComponent);
    await settle(f);
    http.expectOne('/api/reference').error(new ProgressEvent('error'));
    let el = await settle(f);
    const field = el.querySelector('app-list-field')!;
    expect(field.textContent).toContain('Could not load the networks.');
    expect(field.textContent).not.toContain('must be added');
    field.querySelector('button')!.click();
    answer(CORPORATE);
    el = await settle(f);
    expect(select(el, 'a-net').value).toBe('corporate');
  });
});
