import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../core/auth.service';
import { AccessModuleDef, AppSettings } from '../../core/models';
import { OrgProfileService } from '../../core/org-profile.service';
import { ReferenceService } from '../../core/reference.service';
import { timeZones } from '../../core/time-zones';
import { AccessService } from '../admin/access.service';
import { parseErrorDetail } from '../admin/admin-error.util';
import { ListCardComponent } from '../admin/list-card.component';
import { ModulesCardComponent } from '../admin/modules-card.component';
import { SampleDataCardComponent } from '../admin/sample-data-card.component';
import { SETTINGS_STYLES } from '../admin/settings-styles';
import { SettingsService } from '../admin/settings.service';
import { GateMarkComponent } from '../auth/gate-mark.component';
import { GATE_STYLES } from '../auth/gate-styles';

const STEPS = ['Administrator', 'Organisation', 'Networks', 'Sites', 'Modules', 'Sample data'] as const;
const FIRST_OPTIONAL = 2; // by then the administrator exists and is signed in
const MIN_PASSWORD = 10;
/** The fields of the first step, as the server names them. */
const ADMINISTRATOR = new Set(['code', 'full_name', 'email', 'password']);

/**
 * The first start of a new installation. The administrator and the organisation are sent together after the
 * second step. The later steps are Admin's own cards, which save as they go, so leaving at any of them leaves
 * a working app; coming back is done in Admin, since this page is gone once somebody has an account.
 */
@Component({
  selector: 'app-setup',
  standalone: true,
  imports: [FormsModule, GateMarkComponent, ListCardComponent, ModulesCardComponent, SampleDataCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="gate" [class.lists]="step() >= firstOptional">
      <div class="page">
        <header>
          <app-gate-mark />
          <h1>Set up SVCLand</h1>
          <p #place class="place" tabindex="-1">Step {{ step() + 1 }} of {{ steps.length }}<span class="sr">: {{ steps[step()] }}</span></p>
        </header>

        @if (error()) {
          <div class="error enter" role="alert">{{ error() }}</div>
        }

        @switch (step()) {
          @case (0) {
            <form class="card block" (ngSubmit)="toOrganisation()">
              <h2>Administrator</h2>
              <div class="fg">
                <label class="field" for="code">Code from the server's log</label>
                <input id="code" class="input code" name="code" [(ngModel)]="code" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" required />
              </div>
              <div class="fg">
                <label class="field" for="name">Full name</label>
                <input id="name" class="input" name="name" [(ngModel)]="fullName" maxlength="120" autocomplete="name" autocapitalize="words" required />
              </div>
              <div class="fg">
                <label class="field" for="email">Email</label>
                <input id="email" class="input" type="email" name="email" [(ngModel)]="email" autocomplete="email" autocapitalize="off" spellcheck="false" required />
              </div>
              <div class="fg">
                <label class="field" for="password">Password (min {{ minPassword }} characters)</label>
                <input id="password" class="input" type="password" name="password" [(ngModel)]="password" maxlength="72" autocomplete="new-password" required />
              </div>
              <div class="fg">
                <label class="field" for="again">Password again</label>
                <input id="again" class="input" type="password" name="again" [(ngModel)]="again" maxlength="72" autocomplete="new-password" required />
              </div>
              <button class="btn btn-lg btn-primary wide-btn" type="submit">Continue</button>
            </form>
          }
          @case (1) {
            <form class="card block" (ngSubmit)="create()">
              <h2>Organisation</h2>
              <div class="fg">
                <label class="field" for="org">Organisation name</label>
                <input id="org" class="input" name="org" [(ngModel)]="orgName" maxlength="120" autocomplete="organization" required />
              </div>
              <div class="fg">
                <label class="field" for="short">IT team name</label>
                <input id="short" class="input" name="short" [(ngModel)]="shortName" maxlength="40" autocomplete="off" required />
              </div>
              <div class="fg">
                <label class="field" for="zone">Time zone</label>
                <select id="zone" class="input" name="zone" [(ngModel)]="timezone">
                  @for (z of zones; track z) {
                    <option [value]="z">{{ z }}</option>
                  }
                </select>
              </div>
              <div class="fg">
                <label class="field" for="logo">Logo</label>
                <span class="logo">
                  <input #file id="logo" type="file" hidden accept="image/png,image/jpeg,image/webp" (change)="logo.set(file.files?.[0] ?? null)" />
                  <button type="button" class="btn btn-sm" (click)="file.click()">{{ logo() ? 'Replace' : 'Choose' }}</button>
                  @if (logo(); as chosen) {
                    <span class="file">{{ chosen.name }}</span>
                  }
                </span>
              </div>
              <div class="acts">
                <button type="button" class="btn btn-lg" [disabled]="busy()" (click)="go(0)">Back</button>
                <button class="btn btn-lg btn-primary" type="submit" [disabled]="busy()">{{ busy() ? 'Setting up' : 'Continue' }}</button>
              </div>
            </form>
          }
          @case (2) {
            @if (ref.loaded()) { <app-list-card list="networks" /> }
          }
          @case (3) {
            @if (ref.loaded()) { <app-list-card list="sites" /> }
          }
          @case (4) {
            @if (settings(); as s) {
              <app-modules-card [settings]="s" [modules]="modules()" (settingsChange)="settings.set($event)" />
            }
          }
          @case (5) {
            <app-sample-data-card />
          }
        }

        @if (step() >= firstOptional) {
          @if (loadFailed() || ref.failed()) {
            <div class="error enter" role="alert">Could not load this step. <button type="button" class="btn btn-sm" (click)="load()">Try again</button></div>
          }
          <div class="acts">
            @if (step() > firstOptional) {
              <button type="button" class="btn btn-lg" (click)="go(step() - 1)">Back</button>
            }
            @if (last()) {
              <button type="button" class="btn btn-lg btn-primary" [disabled]="busy()" (click)="finish()">Open SVCLand</button>
            } @else {
              <button type="button" class="btn btn-lg" [disabled]="busy()" (click)="finish()">Do the rest later in Admin</button>
              <button type="button" class="btn btn-lg btn-primary" (click)="go(step() + 1)">Continue</button>
            }
          </div>
        }
      </div>
    </main>
  `,
  styles: [
    GATE_STYLES,
    SETTINGS_STYLES,
    `
      .page { width: min(480px, 100%); }
      .lists { align-items: flex-start; }
      .lists .page { width: min(760px, 100%); }
      header { margin-bottom: var(--s4); }
      .place { margin: 6px 0 0; color: var(--ink-3); font-size: 14px; }
      .place:focus { outline: none; }
      .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      form.block { padding: var(--s5); }
      h2 { margin-bottom: 0; }
      .error { margin-bottom: var(--s3); }
      .code { font-family: var(--font-mono); letter-spacing: 0.08em; text-transform: uppercase; }
      .logo { display: flex; align-items: center; gap: var(--s3); min-width: 0; }
      .file { min-width: 0; overflow-wrap: anywhere; font-size: 13.5px; color: var(--ink-2); }
      .acts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s2); }
      @media (max-width: 480px) {
        .acts { flex-direction: column-reverse; }
        .acts .btn { width: 100%; justify-content: center; }
      }
    `,
  ],
})
export class SetupComponent {
  private readonly auth = inject(AuthService);
  private readonly org = inject(OrgProfileService);
  private readonly router = inject(Router);
  private readonly settingsSvc = inject(SettingsService);
  private readonly access = inject(AccessService);
  private readonly injector = inject(Injector);
  protected readonly ref = inject(ReferenceService);
  private readonly place = viewChild<ElementRef<HTMLElement>>('place');

  protected readonly steps = STEPS;
  protected readonly firstOptional = FIRST_OPTIONAL;
  protected readonly minPassword = MIN_PASSWORD;
  protected readonly step = signal(0);
  protected readonly last = computed(() => this.step() === STEPS.length - 1);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly loadFailed = signal(false);
  protected readonly settings = signal<AppSettings | null>(null);
  protected readonly modules = signal<AccessModuleDef[]>([]);
  protected readonly logo = signal<File | null>(null);

  protected code = '';
  protected fullName = '';
  protected email = '';
  protected password = '';
  protected again = '';
  protected orgName = '';
  protected shortName = this.org.profile().short_name;
  protected timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  protected readonly zones = timeZones(this.timezone);

  protected go(step: number, error = ''): void {
    this.error.set(error);
    this.step.set(step);
    afterNextRender(() => this.place()?.nativeElement.focus(), { injector: this.injector });
  }

  protected toOrganisation(): void {
    if (!this.code.trim() || !this.fullName.trim() || !this.email.trim() || !this.password) {
      this.error.set('Please fill in the code, your name, email and a password.');
    } else if (this.password.length < MIN_PASSWORD) {
      this.error.set(`Password must be at least ${MIN_PASSWORD} characters.`);
    } else if (this.password !== this.again) {
      this.error.set('The two passwords are not the same.');
    } else {
      this.go(1);
    }
  }

  protected async create(): Promise<void> {
    if (this.busy()) return;
    if (!this.orgName.trim() || !this.shortName.trim()) {
      this.error.set('Please fill in both names.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.setUp({
        code: this.code, full_name: this.fullName, email: this.email.trim(), password: this.password,
        org_name: this.orgName, short_name: this.shortName, timezone: this.timezone,
      });
    } catch (err: unknown) {
      await this.refused(err);
      this.busy.set(false);
      return;
    }
    this.password = this.again = this.code = '';
    const logoError = await this.saveLogo();
    await this.org.load();
    void this.load();
    this.busy.set(false);
    this.go(FIRST_OPTIONAL, logoError);
  }

  /** Back to the step that has the field in question, or to sign-in when somebody else was first. */
  private async refused(err: unknown): Promise<void> {
    const status = err instanceof HttpErrorResponse ? err.status : 0;
    if (status === 409) {
      await this.org.load();
      void this.router.navigateByUrl('/login');
      return;
    }
    const detail = (err as HttpErrorResponse).error?.detail as unknown;
    const fields = Array.isArray(detail) ? detail.map((d: { loc?: unknown[] }) => String(d.loc?.at(-1))) : [];
    const first = status === 403 || status === 429 || fields.some((f) => ADMINISTRATOR.has(f));
    this.go(first ? 0 : 1, parseErrorDetail(err) ?? 'Could not set up SVCLand. Try again.');
  }

  /** The administrator exists by now: a logo that is refused stops nothing. */
  private async saveLogo(): Promise<string> {
    const logo = this.logo();
    if (!logo) return '';
    try {
      await this.org.replaceLogo(logo);
      return '';
    } catch (err: unknown) {
      const why = parseErrorDetail(err);
      return ['The logo was not saved', ...(why ? [why] : []), 'Add it in Admin, Settings.'].join('. ');
    }
  }

  protected async load(): Promise<void> {
    this.loadFailed.set(false);
    try {
      const [settings, modules] = await Promise.all([this.settingsSvc.load(), this.access.listModules(), this.ref.load()]);
      this.settings.set(settings);
      this.modules.set(modules);
    } catch {
      this.loadFailed.set(true);
    }
  }

  protected async finish(): Promise<void> {
    this.busy.set(true);
    await this.auth.refresh(); // the modules may have changed what there is to open
    void this.router.navigateByUrl('/');
  }
}
