import { ChangeDetectionStrategy, Component, OnInit, inject, output, signal } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { ReferenceService } from '../../core/reference.service';
import { parseErrorDetail } from './admin-error.util';
import { ADMIN_STYLES } from './admin-ui';
import { SECTION_STYLES } from './settings-styles';

/** `/api/setup/sample` */
export interface SampleStatus {
  /** False where the organisation has its own data: the card then shows nothing. */
  offered: boolean;
  added: boolean;
  /** Removed already, apart from what `stays`. */
  removed: boolean;
  stays: { name: string; kind: string; why: string }[];
}

const PATH = '/setup/sample';

/** Add or remove the sample data: in Admin's Settings and in setup. */
@Component({
  selector: 'app-sample-data-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (sample(); as s) {
      @if (s.offered) {
        <section class="card panel">
          <header class="panel-head">
            <div>
              <h2 tabindex="-1">Sample data</h2>
              <p class="sub">{{ s.added ? 'Made-up people, tasks, devices and tickets are mixed in with yours. Remove them when you start for real.' : 'Fill the app with made-up people, tasks, devices and tickets to try it out. You can remove them later.' }}</p>
            </div>
            <div class="panel-acts">
              @if (s.added) {
                <button type="button" class="btn btn-danger" [disabled]="busy()" (click)="remove()">{{ busy() ? 'Removing' : 'Remove sample data' }}</button>
              } @else {
                <button type="button" class="btn" [disabled]="busy()" (click)="add()">{{ busy() ? 'Adding' : 'Add sample data' }}</button>
              }
            </div>
          </header>
          @if (error()) {
            <div class="admin-error" role="alert">{{ error() }}</div>
          }
          <div role="status">
            @if (s.stays.length) {
              <h3>{{ s.removed ? 'Removed, except what you use' : 'These stay when you remove the rest, because you use them' }}</h3>
              <ul>
                @for (row of s.stays; track $index) {
                  <li><span class="name">{{ row.name }}</span>&ngsp;<span class="why">{{ row.kind }}. {{ row.why }}</span></li>
                }
              </ul>
            }
          </div>
        </section>
      }
    }
  `,
  styles: [
    ADMIN_STYLES,
    SECTION_STYLES,
    `
      h3 { margin: 0; padding: var(--s3) var(--s4) var(--s2); border-top: 1px solid var(--line-soft); font-size: 14.5px; font-weight: 600; color: var(--ink-2); }
      ul { margin: 0; padding: 0; list-style: none; }
      li { display: flex; flex-wrap: wrap; gap: 2px var(--s3); padding: var(--s2) var(--s4); border-top: 1px solid var(--line-soft); font-size: 14.5px; }
      .name { min-width: 0; overflow-wrap: anywhere; }
      .why { display: inline-block; color: var(--ink-3); }
      .why::first-letter { text-transform: uppercase; }
    `,
  ],
})
export class SampleDataCardComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly ref = inject(ReferenceService);

  /** Whether there is a card at all: the page's index asks. */
  readonly offered = output<boolean>();
  protected readonly sample = signal<SampleStatus | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  async ngOnInit(): Promise<void> {
    try {
      const status = await firstValueFrom(this.api.get<SampleStatus>(PATH));
      this.sample.set(status);
      this.offered.emit(status.offered);
    } catch {
      // no card: the rest of the page still works
    }
  }

  protected add(): Promise<void> {
    return this.change(this.api.post<SampleStatus>(PATH), 'Could not add the sample data.');
  }

  protected async remove(): Promise<void> {
    if (!confirm('Remove the sample data? You will also lose any changes made to it.')) return;
    await this.change(this.api.delete<SampleStatus>(PATH), 'Could not remove the sample data.');
  }

  private async change(request: Observable<SampleStatus>, failed: string): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      this.sample.set(await firstValueFrom(request));
      void this.ref.load(); // it has a site of its own
    } catch (err: unknown) {
      this.error.set(parseErrorDetail(err) ?? failed);
    } finally {
      this.busy.set(false);
    }
  }
}
