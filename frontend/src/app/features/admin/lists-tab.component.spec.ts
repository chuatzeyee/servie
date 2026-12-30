import { ComponentFixture, TestBed } from '@angular/core/testing';
import { WritableSignal, computed, signal } from '@angular/core';
import { Network, Site, TaskCategory } from '../../core/models';
import { ListName, ReferenceService } from '../../core/reference.service';
import { answer, choose, settle as settled } from './access/testing';
import { ListsTabComponent } from './lists-tab.component';

const CORPORATE: Network = { key: 'corporate', name: 'Corporate', colour: 'green', classification: '', sort: 0 };
const GUEST: Network = { key: 'guest', name: 'Guest', colour: 'amber', classification: 'Public', sort: 1 };
const LAB: Network = { key: 'lab', name: 'Lab', colour: 'red', classification: '', sort: 2 };

const NORTH: Site = { key: 'north', name: 'North', sort: 0 };
const GUEST_HOUSE: Site = { key: 'guest', name: 'Guest house', sort: 1 };

describe('ListsTabComponent', () => {
  let fixture: ComponentFixture<ListsTabComponent>;
  let el: HTMLElement;
  const networks = signal<Network[]>([]);
  const sites = signal<Site[]>([]);
  const categories = signal<TaskCategory[]>([]);
  const failed = signal(false);
  const loaded = signal(true);
  let ref: jasmine.SpyObj<Pick<ReferenceService, 'load' | 'add' | 'update' | 'remove'>>;

  beforeEach(async () => {
    networks.set([CORPORATE, GUEST, LAB]);
    sites.set([NORTH, GUEST_HOUSE]);
    categories.set([{ key: 'projects', name: 'Projects', sort: 0 }]);
    failed.set(false);
    loaded.set(true);
    ref = jasmine.createSpyObj('ReferenceService', ['load', 'add', 'update', 'remove']);
    ref.load.and.resolveTo();
    ref.remove.and.resolveTo();
    const store = (list: ListName): WritableSignal<Site[]> => ({ networks: networks as WritableSignal<Site[]>, sites, categories })[list];
    ref.update.and.callFake(async (list, key, change) => {
      const rows = store(list)();
      const others = rows.filter((n) => n.key !== key);
      others.splice(change.sort ?? rows.findIndex((n) => n.key === key), 0, { ...rows.find((n) => n.key === key)!, ...change });
      store(list).set(others);
    });
    ref.add.and.callFake(async (list, row) => {
      store(list).update((rows) => [...rows, { ...row, name: row.name!, key: 'new', sort: 3 }]);
    });
    TestBed.configureTestingModule({
      providers: [{ provide: ReferenceService, useValue: { ...ref, networks, sites, categories, failed, loaded: computed(() => loaded()) } }],
    });
    fixture = TestBed.createComponent(ListsTabComponent);
    el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el);
    await settle();
  });
  afterEach(() => el.remove());

  async function settle(): Promise<void> {
    await settled(fixture);
  }
  async function show(list: number): Promise<void> {
    el.querySelectorAll<HTMLButtonElement>('.choice')[list].click();
    await settle();
  }
  const card = (): HTMLElement => el.querySelector<HTMLElement>('app-list-card')!;
  const rows = (): HTMLElement[] => Array.from(card().querySelectorAll<HTMLElement>('.entry[role=group]'));
  const field = (i: number, name: string): HTMLInputElement => rows()[i].querySelector<HTMLInputElement>(`[data-field='${name}']`)!;
  const grip = (i: number): HTMLButtonElement => rows()[i].querySelector<HTMLButtonElement>('.grip')!;
  const arrow = (i: number, key: string): boolean => grip(i).dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
  async function type(i: number, name: string, value: string): Promise<void> {
    field(i, name).value = value;
    field(i, name).dispatchEvent(new Event('change'));
    await settle();
  }
  const refusal = (status: number, detail: string): unknown => ({ status, error: { detail } });

  it('lists the networks in order with their values', () => {
    expect(ref.load).toHaveBeenCalled();
    expect(rows().map((_, i) => field(i, 'name').value)).toEqual(['Corporate', 'Guest', 'Lab']);
    expect(rows().map((_, i) => field(i, 'colour').value)).toEqual(['green', 'amber', 'red']);
    expect(field(1, 'classification').value).toBe('Public');
  });

  it('saves one field when it changes', async () => {
    await type(1, 'name', ' Visitors ');
    expect(ref.update).toHaveBeenCalledOnceWith('networks', 'guest', { name: 'Visitors' });
    await type(1, 'colour', 'red');
    expect(ref.update).toHaveBeenCalledWith('networks', 'guest', { colour: 'red' });
    await type(1, 'classification', '');
    expect(ref.update).toHaveBeenCalledWith('networks', 'guest', { classification: '' });
  });

  it('puts the name back when it is emptied, and tidies spaces without saving', async () => {
    await type(1, 'name', '  ');
    expect(field(1, 'name').value).toBe('Guest');
    await type(1, 'name', ' Guest ');
    expect(field(1, 'name').value).toBe('Guest');
    networks.set([CORPORATE, { ...GUEST, name: 'Guest house' }, LAB]);
    await settle();
    await type(1, 'name', 'Guest   house');
    expect(field(1, 'name').value).toBe('Guest house');
    expect(ref.update).not.toHaveBeenCalled();
  });

  it('shows a refusal in the row it belongs to, until that row is saved', async () => {
    ref.update.and.rejectWith(refusal(409, 'The name Corporate is already used'));
    await type(1, 'name', 'Corporate');
    expect(rows()[1].querySelector('[role=alert]')!.textContent).toContain('The name Corporate is already used');
    expect(field(1, 'name').value).toBe('Corporate');
    ref.update.and.resolveTo({ ...GUEST, name: 'Visitors' });
    await type(1, 'name', 'Visitors');
    expect(el.querySelector('[role=alert]')).toBeNull();
  });

  it('offers the lists with their sizes and edits the one that is chosen', async () => {
    expect(Array.from(el.querySelectorAll('.choice')).map((c) => Array.from(c.children, (part) => part.textContent!.trim()).filter(Boolean).join(' '))).toEqual(['Networks 3 entries', 'Sites 2 entries', 'Task categories 1 entry']);
    expect(el.querySelectorAll('app-list-card').length).toBe(1);
    sites.set([]);
    await show(1);
    expect(card().querySelector('.empty')!.textContent).toContain('Add your first site below.');
  });

  it('moves a network and keeps the keyboard on it', async () => {
    arrow(0, 'ArrowUp');
    arrow(2, 'ArrowDown');
    await settle();
    expect(ref.update).not.toHaveBeenCalled();
    arrow(2, 'ArrowUp');
    await settle();
    expect(ref.update).toHaveBeenCalledOnceWith('networks', 'lab', { sort: 1 });
    expect(document.activeElement).toBe(grip(1));
    await choose(fixture, 'More for Lab', 'Move up');
    expect(ref.update).toHaveBeenCalledWith('networks', 'lab', { sort: 0 });
    expect(rows().map((_, i) => field(i, 'name').value)).toEqual(['Lab', 'Corporate', 'Guest']);
  });

  it('puts the order back when a move is refused', async () => {
    ref.update.and.rejectWith(refusal(500, 'No'));
    arrow(2, 'ArrowUp');
    await settle();
    expect(rows().map((_, i) => field(i, 'name').value)).toEqual(['Corporate', 'Guest', 'Lab']);
    expect(rows()[2].querySelector('[role=alert]')!.textContent).toBe('No');
  });

  it('asks before it deletes, and says what still uses the network', async () => {
    ref.remove.and.rejectWith(refusal(409, 'Used by 3 assets and 1 template'));
    await choose(fixture, 'More for Guest', 'Delete network');
    expect(ref.remove).not.toHaveBeenCalled();
    await answer(fixture);
    expect(ref.remove).toHaveBeenCalledOnceWith('networks', 'guest');
    expect(card().querySelector('dialog[open] [role=alert]')!.textContent).toBe('Used by 3 assets and 1 template');
  });

  it('adds a network and is ready for the next', async () => {
    const form = card().querySelector('form.add')!;
    const name = form.querySelector<HTMLInputElement>("[data-field='name']")!;
    const add = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(add.disabled).toBeTrue();
    name.value = ' Factory ';
    name.dispatchEvent(new Event('input'));
    await settle();
    add.click();
    await settle();
    expect(ref.add).toHaveBeenCalledOnceWith('networks', { name: 'Factory', colour: 'green', classification: '' });
    expect(name.value).toBe('');
    expect(document.activeElement).toBe(name);
    expect(rows().length).toBe(4);
  });

  it('keeps what was typed when a new network is refused', async () => {
    ref.add.and.rejectWith(refusal(409, 'The name Guest is already used'));
    const form = card().querySelector('form.add')!;
    const name = form.querySelector<HTMLInputElement>("[data-field='name']")!;
    name.value = 'Guest';
    name.dispatchEvent(new Event('input'));
    await settle();
    form.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await settle();
    expect(name.value).toBe('Guest');
    expect(form.querySelector('[role=alert]')!.textContent).toContain('The name Guest is already used');
  });

  it('edits the sites in a card of their own, by name alone', async () => {
    await show(1);
    expect(card().querySelector('h2')!.textContent).toBe('Sites');
    expect(rows().map((_, i) => field(i, 'name').value)).toEqual(['North', 'Guest house']);
    expect(card().querySelector('[data-field=colour], [data-field=classification]')).toBeNull();
    expect(field(0, 'name').getAttribute('maxlength')).toBe('40');

    await type(0, 'name', ' Far   north ');
    expect(ref.update).toHaveBeenCalledOnceWith('sites', 'north', { name: 'Far north' });

    await choose(fixture, 'More for Guest house', 'Delete site');
    await answer(fixture);
    expect(ref.remove).toHaveBeenCalledOnceWith('sites', 'guest');
    expect(document.activeElement).withContext('the row is gone').toBe(card().querySelector('h2'));

    const name = card().querySelector<HTMLInputElement>("form.add [data-field='name']")!;
    name.value = 'West';
    name.dispatchEvent(new Event('input'));
    await settle();
    card().querySelector<HTMLButtonElement>('.add button[type=submit]')!.click();
    await settle();
    expect(ref.add).toHaveBeenCalledOnceWith('sites', { name: 'West' });
    expect(document.activeElement).toBe(name);
  });

  it('edits the task categories in a card of their own, by name alone', async () => {
    await show(2);
    expect(card().querySelector('h2')!.textContent).toBe('Task categories');
    expect(card().querySelector('[data-field=colour], [data-field=classification]')).toBeNull();
    expect(card().querySelector('form.add')!.textContent).toContain('New category');
    expect(field(0, 'name').getAttribute('maxlength')).toBe('60');
    await type(0, 'name', 'Big projects');
    expect(ref.update).toHaveBeenCalledOnceWith('categories', 'projects', { name: 'Big projects' });
  });

  it('says when the lists could not be read, and offers no form until they are', async () => {
    networks.set([]);
    loaded.set(false);
    failed.set(true);
    await settle();
    expect(el.querySelector('[role=alert]')!.textContent).toContain('Could not load the lists.');
    expect(el.querySelector('form')).toBeNull();
  });
});
