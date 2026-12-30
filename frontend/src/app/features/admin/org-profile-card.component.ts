import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideImage } from '@ng-icons/lucide';
import { BRAND, HOSTED } from '../../core/edition';
import { OrgLogoComponent } from '../../core/org-logo.component';
import { OrgProfileService } from '../../core/org-profile.service';
import { parseErrorDetail } from './admin-error.util';
import { ADMIN_STYLES } from './admin-ui';
import { AppPreviewComponent } from './settings/app-preview.component';
import { LineField } from './settings/fields';
import { LineFieldComponent } from './settings/line-field.component';
import { SettingsDraft } from './settings/settings-draft';
import { SECTION_STYLES } from './settings-styles';
import { SettingsService } from './settings.service';

const FIELDS: readonly LineField[] = [
  {
    key: 'org_name', label: 'Organisation name', max: 120,
    help: HOSTED
      ? 'Shown on the page where people sign in, and in your list of organisations.'
      : 'Read out with the logo on the sign-in page, and told to the AI when it is asked about tickets.',
  },
  { key: 'short_name', label: 'IT team name', max: 40, help: 'What your team is called in the ticket pages, the request form and the weekly email.' },
  { key: 'division', label: 'Division', max: 80, placeholder: 'None', help: 'The request form opens by saying it is for staff of this division. Leave it empty and the form names no division.' },
  { key: 'banner', label: 'Banner', max: 80, placeholder: 'None', help: 'A line across the top of every page, even before people sign in. Use it for a notice such as "Internal use only".' },
];

/** Settings, Organisation: the logo, which is saved at once, the names, and a picture of both in the app. */
@Component({
  selector: 'app-org-profile-card',
  standalone: true,
  imports: [AppPreviewComponent, LineFieldComponent, NgIcon, OrgLogoComponent],
  providers: [provideIcons({ lucideImage })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel" aria-labelledby="org-h">
      <header class="panel-head">
        <div><h2 id="org-h" tabindex="-1">Organisation</h2><p class="sub">How your organisation appears in {{ brand }}.</p></div>
      </header>

      <div class="identity">
        <div class="plate" [class.none]="!hasLogo()">
          @if (hasLogo()) {<app-org-logo [alt]="'Logo of ' + name()" />} @else {<ng-icon name="lucideImage" size="30" aria-hidden="true" />}
        </div>
        <div class="about">
          <h3>Logo</h3>
          <p class="help">A PNG, JPEG or WebP file. People see it at the top of the menu, on the sign-in page and on the request form. It's saved as soon as you choose it.</p>
          <span class="logo">
            <input #file id="org-logo" type="file" hidden aria-label="Logo" accept="image/png,image/jpeg,image/webp" (change)="saveLogo($event)" />
            <button type="button" class="btn" [disabled]="logoBusy()" (click)="file.click()">{{ hasLogo() ? 'Replace' : 'Upload' }}</button>
            @if (draft.shown().logo_uploaded) {
              <button type="button" class="btn btn-ghost logo-remove" [disabled]="logoBusy()" (click)="removeLogo()">Remove</button>
            }
          </span>
          @if (error()) {<p class="bad" role="alert">{{ error() }}</p>}
        </div>
      </div>

      @for (f of fields; track f.key) {<app-line-field [field]="f" />}

      <app-preview />
    </section>
  `,
  styles: [
    ADMIN_STYLES,
    SECTION_STYLES,
    `
    .identity { display: grid; grid-template-columns: 200px minmax(0, 1fr); align-items: center; gap: var(--s4) var(--s5); padding: 0 var(--s4) var(--s4); }
    .plate { --logo-h: 72px; display: grid; place-items: center; height: 128px; padding: var(--s3); overflow: hidden; border: 1px solid var(--line-strong); border-radius: var(--r2); background: var(--void); color: var(--ink-3); }
    .plate ::ng-deep img { max-width: 100%; }
    .plate.none { border-style: dashed; }
    h3 { margin: 0; color: var(--ink); font-size: 15px; font-weight: 600; }
    .logo { display: flex; flex-wrap: wrap; gap: var(--s2); margin-top: var(--s3); }
    @media (max-width: 720px) { .identity { grid-template-columns: minmax(0, 1fr); padding: 0 var(--s3) var(--s3); } }
    `,
  ],
})
export class OrgProfileCardComponent {
  private readonly svc = inject(SettingsService);
  private readonly org = inject(OrgProfileService);
  protected readonly draft = inject(SettingsDraft);

  protected readonly brand = BRAND;
  protected readonly fields = FIELDS;
  protected readonly name = computed(() => this.draft.saved()?.org_name ?? '');
  protected readonly hasLogo = computed(() => this.org.profile().has_logo);
  protected readonly logoBusy = signal(false);
  protected readonly error = signal('');

  protected async saveLogo(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    await this.changeLogo(() => this.org.replaceLogo(file), true, 'Could not save the logo.');
    input.value = '';
  }

  protected async removeLogo(): Promise<void> {
    if (!confirm('Remove the logo?')) return;
    await this.changeLogo(() => this.org.removeLogo(), false, 'Could not remove the logo.');
  }

  private async changeLogo(change: () => Promise<void>, uploaded: boolean, failed: string): Promise<void> {
    this.error.set('');
    this.logoBusy.set(true);
    try {
      await this.svc.inTurn(change);
      this.draft.accept({ ...this.draft.saved()!, logo_uploaded: uploaded });
    } catch (err: unknown) {
      this.error.set(parseErrorDetail(err) ?? failed);
    } finally {
      this.logoBusy.set(false);
    }
  }
}
