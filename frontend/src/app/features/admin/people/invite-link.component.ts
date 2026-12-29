import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideCopy } from '@ng-icons/lucide';
import { pageUrl } from '../../../core/edition';
import { PeopleStore } from './people.store';

/** Adding people where they register themselves: the link to send them, and what happens then. */
@Component({
  selector: 'app-invite-link',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideCheck, lucideCopy })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p>People ask for an account themselves. Send them this link.</p>
    <label for="invite-link">Link to register</label>
    <div class="link">
      <input #field id="invite-link" class="input" readonly [value]="link" (focus)="field.select()" />
      <button type="button" class="btn btn-primary" (click)="copy(field)"><ng-icon [name]="copied() ? 'lucideCheck' : 'lucideCopy'" size="16" aria-hidden="true" />{{ copied() ? 'Copied' : 'Copy' }}</button>
    </div>
    <h3>What happens then</h3>
    <ol>
      <li>They give their name, their e-mail address and a password.@if (domains().length) { Only addresses at {{ domains().join(' or ') }} can register.}</li>
      @if (waits()) {
        <li>They wait at the top of this page until you approve them and choose their profile.</li>
      } @else {
        <li>They can sign in at once@if (profile(); as name) {, with the profile {{ name }}}. You can change that here.</li>
      }
    </ol>
  `,
  styles: `
    p { margin: 0 0 var(--s4); color: var(--ink-2); font-size: 15px; line-height: 1.5; }
    label { display: block; margin-bottom: 6px; color: var(--ink); font-size: 14.5px; font-weight: 550; }
    .link { display: flex; gap: var(--s2); }
    .link .input { flex: 1; min-width: 0; height: 44px; padding-block: 0; font-size: 15px; }
    .link .btn { flex: none; min-width: 104px; min-height: 44px; }
    h3 { margin: var(--s5) 0 var(--s2); color: var(--ink); font-size: 15px; font-weight: 600; }
    ol { display: grid; gap: var(--s2); margin: 0; padding-left: 20px; color: var(--ink-2); font-size: 15px; line-height: 1.5; }
  `,
})
export class InviteLinkComponent {
  private readonly store = inject(PeopleStore);
  protected readonly link = pageUrl('/register');
  protected readonly copied = signal(false);
  protected readonly domains = computed(() => this.store.settings()?.email_domains ?? []);
  /** As the server has it: with no domains anybody can register, so somebody must approve. */
  protected readonly waits = computed(() => !this.domains().length || (this.store.settings()?.approval_required ?? true));
  protected readonly profile = computed(() => {
    const id = this.store.settings()?.default_profile_id;
    return this.store.profiles().find((p) => p.id === id)?.name ?? '';
  });

  protected copy(field: HTMLInputElement): void {
    field.select(); // for the keyboard, where the browser keeps the clipboard to itself
    navigator.clipboard?.writeText(this.link).then(() => this.copied.set(true), () => this.copied.set(false));
  }
}
