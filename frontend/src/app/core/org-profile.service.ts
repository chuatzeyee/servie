import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { PageWords } from './models';
import { Theme } from './theme.service';
import { resourceUrl, storageKey } from './edition';

/** `GET /api/profile`: what anyone may know about the organisation, signed in or not. */
export interface OrgProfile {
  name: string;
  /** The IT team's own name: 'the IT team', 'Service Desk'. */
  short_name: string;
  /** Whose staff the public request form is for; empty to leave that out. */
  division: string;
  /** What the sign-in pages call the email field. */
  email_label: string;
  /** What they call a person's title. */
  title_label: string;
  /** Who approves a new account: 'an administrator'. */
  approver: string;
  /** Shown above the app's pages and the signed-out ones (OrgBannerComponent); empty for none. */
  banner: string;
  /** Who may register; empty for anyone, with approval. */
  email_domains: string[];
  /** IANA name: the zone whose date is "today" for tickets. */
  timezone: string;
  /** 1 to 12: the month the financial year starts. */
  fy_start_month: number;
  /** The grey text in the public request form's empty fields. */
  example_location: string;
  example_request: string;
  /** Who in the division the request form is for: 'staff'. */
  request_audience: string;
  has_logo: boolean;
  setup_needed: boolean;
}

export const ORG_PROFILE_KEY = storageKey('org_profile');
/** How long a first visit waits for the profile before starting with the neutral names. */
export const PROFILE_INIT_TIMEOUT_MS = 3_000;

const NEUTRAL: OrgProfile = {
  name: 'Your organisation', short_name: 'IT', division: '', email_label: 'Work email', title_label: 'Position', approver: 'an administrator', banner: '', email_domains: [],
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, fy_start_month: 1, example_location: 'Main office, room 2-10',
  example_request: 'Set up 3 laptops for new joiners', request_audience: 'staff', has_logo: false, setup_needed: false,
};

/** Only until a user stored without some of these has been read again. */
export const NEUTRAL_WORDS: PageWords = {
  dataset_labels: { interaction: 'Walk-ups', incident: 'Incidents' },
  storage_label: 'Storage Device Management', storage_item: 'Storage device', storage_note: '', storage_title: '',
  weekly_heading: 'Management Weekly Update', weekly_note: 'The Management Weekly Update always covers both.', uploads: 'Walk-ups and Incidents',
  picture_name: 'it_ticket_summary', alerts_reason: 'monitoring alert', facilities_reason: 'facilities category',
  access_contact: 'an administrator', speech_language: '', upload_key_setting: '',
  example_asset: 'LT-01024', example_next_asset: 'LT-01025', example_key: 'Block B 2-10 main door', example_key_code: 'K-0042',
  example_key_holder: 'Alex Morgan, visitor', example_task: 'Renew the antivirus contract',
  example_blocker: "Waiting for the supplier's quote", example_people: 'Finance, Alex from Security', example_excluded_topic: 'Offboarding', bookmark_note: '',
  example_key_notes: '', example_approval: 'e.g. Budget owner', loan_rule: '', free_note: '', lead_label: 'Lead',
  category_tones: { 'end-user-support': 'green', projects: 'amber', policy: 'duty', procurement: 'duty' },
  questions: [
    'My account is locked after too many wrong passwords. What do I do?',
    'How do I set up an authenticator app on my new phone?',
    'My laptop is asking for a recovery key after a restart.',
    'How do I release a quarantined email?',
    'How do I send a large file to someone outside?',
    'How do I install an application on my laptop?',
  ],
};

/** A name as it reads inside a sentence: 'storage device', but 'USB'. */
export function midSentence(name: string): string {
  return /^.\p{Lu}/u.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1);
}

@Injectable({ providedIn: 'root' })
export class OrgProfileService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly stored = readStored();
  private readonly current = signal<OrgProfile>({ ...NEUTRAL, ...this.stored, setup_needed: false });
  private readonly logoVersion = signal(0);
  private asked = 0;
  private shown = 0;

  readonly profile = this.current.asReadonly();
  readonly emailPlaceholder = computed(() => `you@${this.profile().email_domains[0] ?? 'example.com'}`);
  /** The names that signed-in pages use: they come with the user, not with the profile, which is open to anyone. */
  readonly words = computed<PageWords>(() => ({ ...NEUTRAL_WORDS, ...this.auth.user()?.words }));
  readonly speechLanguage = computed(() => this.words().speech_language || navigator.language);
  /** The profile is this organisation's own (from an earlier visit or the server), not the neutral one. One stored
   * before it held the time zone and year does not count: the app would start in the wrong year. Nor does one from before setup: only the server knows whether that is still needed. */
  known = !!this.stored?.timezone && !!this.stored.fy_start_month && !this.stored.setup_needed;

  /** Reads the profile again; what is shown stays as it is when the server does not answer. */
  async load(): Promise<void> {
    const turn = ++this.asked;
    try {
      const profile = await firstValueFrom(this.api.get<OrgProfile>('/profile'));
      if (turn < this.shown) return; // a later request was answered first
      this.shown = turn;
      this.current.set(profile);
      this.known = true;
      localStorage.setItem(ORG_PROFILE_KEY, JSON.stringify(profile));
    } catch {
      // offline, or storage blocked (private mode): the next load tries again
    }
  }

  async replaceLogo(image: Blob): Promise<void> {
    await firstValueFrom(this.api.put('/profile/logo', image));
    this.logoVersion.update((v) => v + 1);
    await this.load();
  }

  async removeLogo(): Promise<void> {
    await firstValueFrom(this.api.delete('/profile/logo'));
    this.logoVersion.update((v) => v + 1);
    await this.load();
  }

  logoUrl(theme: Theme): string {
    return resourceUrl(`/api/profile/logo?theme=${theme}&v=${this.logoVersion()}`);
  }
}

function readStored(): Partial<OrgProfile> | null {
  try {
    const p = JSON.parse(localStorage.getItem(ORG_PROFILE_KEY) ?? 'null') as Partial<OrgProfile> | null;
    return p && Array.isArray(p.email_domains) && typeof p.short_name === 'string' ? p : null;
  } catch {
    return null;
  }
}

/** APP_INITIALIZER factory: a first visit waits for the profile, later ones start with the stored ones. */
export function initOrgProfile(org: OrgProfileService): () => Promise<void> {
  return () => {
    const loaded = org.load();
    if (org.known) return Promise.resolve();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PROFILE_INIT_TIMEOUT_MS);
    });
    return Promise.race([loaded, timeout]).finally(() => clearTimeout(timer));
  };
}
