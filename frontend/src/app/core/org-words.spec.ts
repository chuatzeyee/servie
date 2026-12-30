import { Type, signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { AskComponent } from '../features/ask/ask.component';
import { ChatInsightsComponent } from '../features/ask/insights.component';
import { InventoryComponent } from '../features/inventory/inventory.component';
import { StorageLoansComponent } from '../features/inventory/storage-loans.component';
import { BatchSheetComponent, NewAssetSheetComponent } from '../features/inventory/inventory-sheets.component';
import { KeyEditSheetComponent } from '../features/inventory/key-sheets.component';
import { NoAccessComponent } from '../features/no-access/no-access.component';
import { RequestFormComponent } from '../features/requests/request-form.component';
import { StocktakeVoice } from '../features/stocktake/stocktake-voice';
import { ReportSetupComponent } from '../features/tickets/reports/report-setup.component';
import { UploadZoneComponent } from '../features/tickets/settings/upload-zone.component';
import { TaskCardComponent } from '../features/tasks/task-card.component';
import { StudioFeedComponent } from '../features/admin/studio-feed.component';
import { AuthService } from './auth.service';
import { PageWords, Task, User } from './models';
import { NEUTRAL_WORDS, OrgProfileService, midSentence } from './org-profile.service';

const OWN: PageWords = {
  ...NEUTRAL_WORDS, dataset_labels: { interaction: 'Desk visits', incident: 'Calls' }, storage_label: 'USB Loans',
  storage_item: 'USB', storage_title: 'Any USB stick', storage_note: 'Every stick is on loan.', weekly_heading: 'Email to Sam', weekly_note: 'Sam gets both.', uploads: 'Desk visit and call lists',
  access_contact: 'the desk manager', speech_language: 'fr-CA', example_asset: 'AB-1', example_next_asset: 'AB-2', example_key: 'Shed door', example_key_code: 'S-7',
  example_key_holder: 'Robin', example_key_notes: 'On the blue hook', loan_rule: 'Write every loan down.', free_note: 'Ready to help.',
  lead_label: 'Captain', category_tones: { desk: 'amber' }, bookmark_note: 'older ones leave the notes out', questions: ['One?', 'Two?', 'Three?', 'Four?', 'Five?', 'Six?'],
};

/** The organisation's names on the pages: they come with the signed-in user. */
describe('the words of the organisation', () => {
  const user = signal<Partial<User> | null>(null);

  beforeEach(() => {
    user.set(null);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([]),
        { provide: AuthService, useValue: { user, can: () => true } },
      ],
    });
  });

  function page(type: Type<unknown>, inputs: Record<string, unknown> = {}): () => string {
    const f = TestBed.createComponent(type);
    Object.entries(inputs).forEach(([k, v]) => f.componentRef.setInput(k, v));
    return () => {
      f.detectChanges();
      f.detectChanges(); // a drawer opens in an effect of the first
      return (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
    };
  }

  it('are neutral until the user has them, then follow the user', () => {
    const org = TestBed.inject(OrgProfileService);
    expect(org.words()).toEqual(NEUTRAL_WORDS);
    user.set({ words: OWN });
    expect(org.words()).toEqual(OWN);
    user.set({ words: { uploads: 'Lists' } as PageWords }); // stored by an older version of the app
    expect(org.words()).toEqual({ ...NEUTRAL_WORDS, uploads: 'Lists' });
  });

  it('read right inside a sentence', () => {
    expect(['Storage device', 'USB', '', 'X'].map(midSentence)).toEqual(['storage device', 'USB', '', 'x']);
  });

  it('name the storage device in the loans', () => {
    const text = page(StorageLoansComponent);
    expect(text()).toContain('Issue a storage device');
    expect(text()).toContain('Select a storage device');
    user.set({ words: OWN });
    expect(text()).toContain('Issue a USB');
  });

  it('add the rule about loans under an empty list only when there is one', () => {
    const text = page(StorageLoansComponent);
    expect(text()).toMatch(/No loans recorded\. ?(?:Issue|$)/);
    user.set({ words: OWN });
    expect(text()).toContain('No loans recorded. Write every loan down.');
  });

  it("colour a category on a task's card", () => {
    const task = { id: 1, title: 'A', category: 'desk', status: 'todo', owner: { full_name: 'Ana' }, checklist: [], collaborators: [], network_tags: [] };
    const card = TestBed.createComponent(TaskCardComponent).componentInstance;
    card.task = task as unknown as Task;
    expect(card.tone).toBeNull();
    card.task = { ...task, category: 'projects' } as unknown as Task;
    expect(card.tone).toBe('amber');
    user.set({ words: OWN });
    expect(card.tone).toBeNull();
    card.task = task as unknown as Task;
    expect(card.tone).toBe('amber');
  });

  it('name the tab of the loans', () => {
    const text = page(InventoryComponent);
    expect(text()).toContain('Storage Device Management');
    user.set({ words: OWN });
    expect(text()).toContain('USB Loans');
  });

  it('explain the mark of a storage device only when there is something to say', () => {
    const f = TestBed.createComponent(InventoryComponent);
    f.detectChanges();
    const asset = { id: 1, inventory_number: 'PC-1', is_storage_device: true, stage: 'new', asset_type: 'laptop', network: 'corporate', warehouse: { id: 4, name: 'Store' } };
    TestBed.inject(HttpTestingController).match(() => true).forEach((r) =>
      r.flush({ success: true, error: null, data: r.request.url.endsWith('/reference') ? { networks: [], sites: [], categories: [] }
        : r.request.url.endsWith('/assets') ? [asset] : [] }));
    return f.whenStable().then(() => {
      f.detectChanges();
      const mark = (f.nativeElement as HTMLElement).querySelector('.storage-mark')!;
      expect([mark.textContent, mark.getAttribute('title')]).toEqual(['Storage device', null]);
      user.set({ words: OWN });
      f.detectChanges();
      expect([mark.textContent, mark.getAttribute('title')]).toEqual(['USB', 'Any USB stick']);
    });
  });

  it('explain storage devices under a new asset only when there is a note', () => {
    const text = page(NewAssetSheetComponent);
    expect(text()).not.toContain('Every stick');
    user.set({ words: OWN });
    expect(text()).toContain('Every stick is on loan.');
  });

  it('name the exports on the upload screen', () => {
    const text = page(UploadZoneComponent);
    expect(text()).toContain('Walk-ups and Incidents. The dataset is detected');
    user.set({ words: OWN });
    expect(text()).toContain('Desk visit and call lists. The dataset is detected');
  });

  it('name the datasets and the report beside the report', () => {
    const text = page(ReportSetupComponent, { period: 'Week 28', chips: null });
    expect(text()).toContain('Walk-upsIncidentsThe Management Weekly Update always covers both.');
    user.set({ words: OWN });
    expect(text()).toContain('Desk visitsCallsSam gets both.');
  });

  it('name the storage device in the activity list', () => {
    const feed = TestBed.createComponent(StudioFeedComponent).componentInstance;
    expect(feed.verb('issue_storage_loan')).toBe('issued storage device loan');
    user.set({ words: OWN });
    expect(feed.verb('return_storage_loan')).toBe('returned USB loan');
  });

  it('say whom to ask for access', () => {
    const text = page(NoAccessComponent);
    expect(text()).toContain('Ask an administrator.');
    user.set({ words: OWN });
    expect(text()).toContain('Ask the desk manager.');
  });

  it('are the examples in empty fields', () => {
    const examples = (type: Type<unknown>, inputs: Record<string, unknown> = {}) => {
      const f = TestBed.createComponent(type);
      Object.entries(inputs).forEach(([k, v]) => f.componentRef.setInput(k, v));
      f.detectChanges();
      return Array.from((f.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('[placeholder]'), (e) => e.placeholder);
    };
    user.set({ words: OWN });
    expect(examples(NewAssetSheetComponent)).toContain('e.g. AB-1');
    expect(examples(BatchSheetComponent, { template: { id: 1, name: 'Laptops', asset_type: 'laptop', model: '', os: '', network: 'corporate' } })).toContain('AB-1\nAB-2');
    expect(examples(KeyEditSheetComponent)).toEqual(jasmine.arrayContaining(['e.g. Shed door', 'e.g. S-7', 'On the blue hook']));
    // the request form is open to all, so its examples come with the profile
    expect(examples(RequestFormComponent)).toEqual(jasmine.arrayContaining(['e.g. Main office, room 2-10', 'e.g. Set up 3 laptops for new joiners']));
  });

  it('are the questions that IT help begins with', () => {
    sessionStorage.clear();
    user.set({ words: OWN });
    const f = TestBed.createComponent(AskComponent);
    f.detectChanges();
    const topics = Array.from((f.nativeElement as HTMLElement).querySelectorAll('.topic .tq'), (e) => e.textContent);
    expect(topics).toEqual(OWN.questions);
  });

  it('add a note about older bookmarks only when there is one', () => {
    const status = { articles: 0, knowledge_bases: {}, tickets: 0, imported_at: null, can_import: true, import_asks_readers: false, servicenow_url: '', ticket_form: null };
    const own = { words: OWN, ticket_system: { name: 'ServiceNow', url: 'https://desk.example.com', direct_upload: true } };
    user.set({ ...own, words: NEUTRAL_WORDS });
    const text = page(ChatInsightsComponent, { open: true, status });
    expect(text()).toContain('to your bookmarks bar again.');
    user.set(own);
    expect(text()).toContain('to your bookmarks bar again (older ones leave the notes out).');
  });

  it('say which language is spoken, else the browser’s', () => {
    const w = window as unknown as Record<string, unknown>;
    const before = w['SpeechRecognition'];
    const made: { lang?: string }[] = [];
    w['SpeechRecognition'] = class { lang = ''; constructor() { made.push(this); } stop(): void {} };
    try {
      const org = TestBed.inject(OrgProfileService);
      new StocktakeVoice(() => undefined, org.speechLanguage()).destroy();
      user.set({ words: OWN });
      new StocktakeVoice(() => undefined, org.speechLanguage()).destroy();
      expect(made.map((r) => r.lang)).toEqual([navigator.language, 'fr-CA']);
    } finally {
      w['SpeechRecognition'] = before;
    }
  });
});
