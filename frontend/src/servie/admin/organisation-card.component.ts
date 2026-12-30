import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OrgProfileService } from '@app/core/org-profile.service';
import { parseErrorDetail } from '@app/features/admin/admin-error.util';
import { ADMIN_STYLES } from '@app/features/admin/admin-ui';
import { SampleDataCardComponent } from '@app/features/admin/sample-data-card.component';
import { SECTION_STYLES } from '@app/features/admin/settings-styles';
import { moveTo } from '../session/moves';
import { here } from '../session/place';
import { HostedService } from './hosted.service';

/** Admin, Settings: a copy of everything the organisation holds, the sample data, and deleting it all. */
@Component({
  selector: 'servie-organisation-card',
  standalone: true,
  host: { id: 'set-data' },
  imports: [FormsModule, SampleDataCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel">
      <header class="panel-head">
        <div><h2 tabindex="-1">Your data</h2><p class="sub">Export everything your organisation holds as one file (JSON). Lost data can't be restored, so do this now and then.</p></div>
        <div class="panel-acts"><button type="button" class="btn" [disabled]="share() !== null" (click)="export()">{{ share() === null ? 'Export' : percent() }}</button></div>
      </header>
      @if (exportError()) {<div class="admin-error" role="alert">{{ exportError() }}</div>}
    </section>

    <app-sample-data-card />

    <section class="card panel danger">
      <header class="panel-head">
        <div><h2>Delete your organisation</h2><p class="sub">This deletes everything in it at once, for everyone and for good. Nobody can register the address {{ address }} again.</p></div>
        @if (!asking()) {<div class="panel-acts"><button #start type="button" class="btn btn-danger" (click)="ask()">Delete</button></div>}
      </header>
      @if (asking()) {
        <form (ngSubmit)="delete()">
          <label for="delete-name">Type <strong>{{ name() }}</strong> to delete it</label>
          <input #box id="delete-name" name="name" class="input" [(ngModel)]="typed" autocomplete="off" spellcheck="false" />
          @if (deleteError()) {<p class="bad" role="alert">{{ deleteError() }}</p>}
          <div class="acts">
            <button type="submit" class="btn btn-danger" [disabled]="deleting() || typed().trim() !== name().trim()">{{ deleting() ? 'Deleting' : 'Delete everything' }}</button>
            <button type="button" class="btn" [disabled]="deleting()" (click)="keep()">Keep it</button>
          </div>
        </form>
      }
    </section>
  `,
  styles: [
    ADMIN_STYLES,
    SECTION_STYLES,
    `
      .danger { border-color: color-mix(in srgb, var(--danger) 45%, transparent); }
      form { display: grid; gap: var(--s2); padding: var(--s3) var(--s4) var(--s4); border-top: 1px solid var(--line-soft); }
      form .input { max-width: 420px; }
      form label { font-size: 15px; }
      .acts { display: flex; flex-wrap: wrap; gap: var(--s2); }
      @media (max-width: 720px) { form { padding: var(--s3); } }
      @media (pointer: coarse) { .btn { min-height: 44px; } }
    `,
  ],
})
export class OrganisationCardComponent {
  private readonly hosted = inject(HostedService);
  private readonly org = inject(OrgProfileService);
  private readonly injector = inject(Injector);
  private readonly start = viewChild<ElementRef<HTMLElement>>('start');
  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  protected readonly address = here().address;
  protected readonly name = computed(() => this.org.profile().name);
  /** How much of the export has been read; null while none is under way. */
  protected readonly share = signal<number | null>(null);
  protected readonly percent = computed(() => `${Math.round((this.share() ?? 0) * 100)}%`);
  protected readonly exportError = signal('');
  protected readonly asking = signal(false);
  protected readonly typed = signal('');
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal('');

  protected async export(): Promise<void> {
    this.share.set(0);
    this.exportError.set('');
    try {
      const url = URL.createObjectURL(await this.hosted.exportAll((share) => this.share.set(share)));
      const link = Object.assign(document.createElement('a'), { href: url, download: `servie-${this.address}-${new Date().toISOString().slice(0, 10)}.json` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      this.exportError.set(parseErrorDetail(error) ?? "The export didn't finish. Try again.");
    } finally {
      this.share.set(null);
    }
  }

  protected ask(): void {
    this.asking.set(true);
    this.focus(() => this.box());
  }

  protected keep(): void {
    this.asking.set(false);
    this.typed.set('');
    this.deleteError.set('');
    this.focus(() => this.start());
  }

  private focus(target: () => ElementRef<HTMLElement> | undefined): void {
    afterNextRender(() => target()?.nativeElement.focus(), { injector: this.injector });
  }

  protected async delete(): Promise<void> {
    if (this.deleting() || this.typed().trim() !== this.name().trim()) return;
    this.deleting.set(true);
    this.deleteError.set('');
    try {
      await this.hosted.delete(this.typed().trim());
      moveTo({ address: null, path: '/organisations' });
    } catch (error) {
      this.deleteError.set(parseErrorDetail(error) ?? "Your organisation wasn't deleted. Try again.");
      this.deleting.set(false);
    }
  }
}
