import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { BRAND, HOSTED } from '../../../core/edition';
import { AccessProfileSummary } from '../../../core/models';
import { ADMIN_STYLES } from '../admin-ui';
import { SECTION_STYLES } from '../settings-styles';
import { MAX_HOURS, MIN_HOURS } from './fields';
import { SettingsDraft } from './settings-draft';

export const readDomains = (text: string): string[] => text.split(/[\s,;]+/).map((d) => d.replace(/^@/, '')).filter(Boolean);

/**
 * Settings, Joining: who may make an account, what they may do at first, and how long they stay signed in.
 * In Servie an administrator adds people and Google signs them in, so only the profile is left.
 */
@Component({
  selector: 'app-joining-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = draft.shown();
    <section class="card panel">
      <header class="panel-head"><div><h2 tabindex="-1">{{ hosted ? 'New people' : 'Accounts' }}</h2><p class="sub">{{ hosted ? 'What your teammates can do when you first add them.' : 'Who may join, and how long they stay signed in.' }}</p></div></header>

      @if (!hosted) {
        <div class="field">
          <div class="field-l">
            <label for="domain-input">Allowed email domains</label>
            <span class="help" id="domain-help">Only these addresses may register. Separate them with commas. Empty: any address may.</span>
          </div>
          <div class="ctl">
            <input
              id="domain-input" class="input domain-input" placeholder="example.com" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="domain-help"
              [value]="domains()" [attr.aria-invalid]="draft.errors()['email_domains'] ? true : null"
              (input)="typeDomains($any($event.target).value)" (keydown.enter)="draft.save()"
            />
            @if (draft.errors()['email_domains']; as error) {<p class="bad" role="alert">{{ error }}</p>}
          </div>
        </div>

        @if (s.approval_optional) {
          <div class="field">
            <div class="field-l">
              <label for="approval-chk">New accounts wait for approval</label>
              <span class="help" id="approval-help">An administrator lets each person in, under People.</span>
            </div>
            <div class="ctl">
              <input id="approval-chk" type="checkbox" role="switch" class="sw approval-chk" aria-describedby="approval-help" [checked]="s.approval_required" (change)="draft.set({ approval_required: $any($event.target).checked })" />
            </div>
          </div>
        } @else {
          <p class="note approval-note">
            New accounts always wait for approval, under People. {{ brand }} sends no email, so it cannot check that an
            address belongs to the person who registers with it.
          </p>
        }
      }

      <div class="field">
        <div class="field-l">
          <label for="default-profile-sel">Default profile</label>
          <span class="help" id="profile-help">What new people can open and change until you give them another profile.</span>
        </div>
        <div class="ctl">
          <select id="default-profile-sel" class="input default-profile-sel" aria-describedby="profile-help" (change)="draft.set({ default_profile_id: +$any($event.target).value })">
            @for (p of profiles(); track p.id) {<option [value]="p.id" [selected]="p.id === s.default_profile_id">{{ p.name }}</option>}
          </select>
          @if (draft.errors()['default_profile_id']; as error) {<p class="bad" role="alert">{{ error }}</p>}
        </div>
      </div>

      @if (!hosted) {
        <div class="field">
          <div class="field-l">
            <label for="hours-input">Session length</label>
            <span class="help" id="hours-help">After this many hours people sign in again. From {{ min }} to {{ max }}, which is a week.</span>
          </div>
          <div class="ctl">
            <span class="hours"><input
              id="hours-input" class="input hours-input" type="number" inputmode="numeric" aria-describedby="hours-help" [min]="min" [max]="max"
              [value]="hours()" [attr.aria-invalid]="draft.errors()['session_hours'] ? true : null"
              (input)="draft.set({ session_hours: $any($event.target).valueAsNumber })" (keydown.enter)="draft.save()"
            /> hours</span>
            @if (draft.errors()['session_hours']; as error) {<p class="bad" role="alert">{{ error }}</p>}
          </div>
        </div>
      }
    </section>
  `,
  styles: [
    ADMIN_STYLES,
    SECTION_STYLES,
    `
    .note { margin: 0; padding: var(--s3) var(--s4); border-top: 1px solid var(--line-soft); color: var(--ink-2); font-size: 14.5px; line-height: 1.5; text-wrap: pretty; }
    .hours { display: flex; align-items: center; gap: var(--s2); color: var(--ink-2); font-size: 15px; }
    .hours .input { width: 96px; }
    @media (max-width: 720px) { .note { padding: var(--s3); } }
    `,
  ],
})
export class JoiningCardComponent {
  protected readonly draft = inject(SettingsDraft);
  readonly profiles = input.required<AccessProfileSummary[]>();
  protected readonly hosted = HOSTED;
  protected readonly brand = BRAND;
  protected readonly min = MIN_HOURS;
  protected readonly max = MAX_HOURS;
  private readonly typed = signal('');
  /** As it was typed, while that still is what the draft holds: a list written back would take a comma away. */
  protected readonly domains = computed(() => {
    const held = this.draft.shown().email_domains;
    return readDomains(this.typed()).join() === held.join() ? this.typed() : held.join(', ');
  });
  protected readonly hours = computed(() => {
    const { session_hours: hours } = this.draft.shown();
    return Number.isNaN(hours) ? '' : hours;
  });

  protected typeDomains(text: string): void {
    this.typed.set(text);
    this.draft.set({ email_domains: readDomains(text) });
  }
}
