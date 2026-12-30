import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, OnDestroy, OnInit, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft, lucideCamera, lucideCheck, lucideCircleHelp, lucideCopyCheck, lucideMic, lucideX } from '@ng-icons/lucide';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { CountUpDirective } from '../../core/count-up.directive';
import { Asset, SightResult, StocktakeSession, Variance } from '../../core/models';
import { OrgProfileService } from '../../core/org-profile.service';
import { ScanSheetComponent } from '../inventory/scan-sheet.component';
import { COARSE_QUERY, mediaSignal } from '../shared/media';
import { StocktakeItemsComponent } from './stocktake-items.component';
import { assetName, numberForCode, percent, quarterLabel } from './stocktake-model';
import { StocktakeVoice } from './stocktake-voice';
import { COUNT_STYLES } from './stocktake.styles';

type Outcome = 'sighted' | 'dup' | 'miss' | 'ambiguous';

export interface Entry {
  id: number;
  outcome: Outcome;
  /** The number, or what was typed or heard when it is none. */
  title: string;
  detail: string;
  at: Date;
}

const ICONS: Record<Outcome, string> = {
  sighted: 'lucideCheck', dup: 'lucideCopyCheck', miss: 'lucideX', ambiguous: 'lucideCircleHelp',
};
const LOG_MAX = 100;
const LOG_SHOWN = 6;

/** The counting screen, made for one hand on a phone: how far, the last answer and the field at the thumb, and what is still missing. */
@Component({
  selector: 'app-stocktake-count',
  standalone: true,
  imports: [CountUpDirective, DatePipe, FormsModule, NgIcon, ScanSheetComponent, StocktakeItemsComponent],
  providers: [provideIcons({ lucideArrowLeft, lucideCamera, lucideCheck, lucideCircleHelp, lucideCopyCheck, lucideMic, lucideX })],
  templateUrl: './stocktake-count.component.html',
  styles: [COUNT_STYLES],
})
export class StocktakeCountComponent implements OnInit, OnDestroy {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  readonly session = input.required<StocktakeSession>();
  /** Back to the warehouses; the count stays open. */
  readonly leave = output<void>();
  /** The count was finished. */
  readonly finished = output<StocktakeSession>();

  protected readonly quarterLabel = quarterLabel;
  protected readonly icons = ICONS;
  protected readonly name = assetName;
  private readonly seesInventory = this.auth.can('inventory');
  /** The camera reads a label only where the browser can (Chrome, Edge, Android), through the inventory's look-up. */
  protected readonly camera = this.seesInventory && 'BarcodeDetector' in window && !!navigator.mediaDevices;
  protected readonly touch = mediaSignal(COARSE_QUERY);

  readonly variance = signal<Variance | null>(null);
  protected readonly failed = signal(false);
  readonly candidates = signal<Asset[]>([]);
  readonly log = signal<Entry[]>([]);
  readonly entry = signal('');
  protected readonly scanning = signal(false);
  protected readonly closing = signal(false);
  protected readonly error = signal('');
  protected readonly last = computed<Entry | null>(() => this.log()[0] ?? null);
  protected readonly earlier = computed(() => this.log().slice(1, LOG_SHOWN));
  protected readonly done = computed(() => percent(this.variance()?.total_sighted ?? 0, this.variance()?.total_expected ?? 0));
  readonly voice = new StocktakeVoice((text) => void this.sight(text, 'voice'), inject(OrgProfileService).speechLanguage());

  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');
  private varianceSeq = 0;
  private entries = 0;

  ngOnInit(): void {
    this.refreshVariance();
    // a scanner types into the field; on a phone this would bring the keyboard up over the page
    if (!this.touch()) setTimeout(() => this.field()?.nativeElement.focus({ preventScroll: true }));
  }

  ngOnDestroy(): void {
    this.varianceSeq++; // an answer on its way finds nobody
    this.voice.destroy();
  }

  protected refreshVariance(): void {
    // guard against out-of-order answers during rapid sighting
    const seq = ++this.varianceSeq;
    this.failed.set(false);
    this.api.get<Variance>(`/stocktake/sessions/${this.session().id}/variance`).subscribe({
      next: (v) => {
        if (seq === this.varianceSeq) this.variance.set(v);
      },
      error: () => {
        if (seq === this.varianceSeq) this.failed.set(true);
      },
    });
  }

  protected sightEntry(): void {
    const text = this.entry().trim();
    if (!text) return;
    this.entry.set('');
    void this.sight(numberForCode(text, this.variance()), 'manual');
  }

  protected sightListed(a: Asset): void {
    if (!confirm(`Mark ${a.inventory_number} as sighted?`)) return;
    this.entry.set('');
    void this.sight(a.inventory_number, 'manual');
  }

  protected pickCandidate(a: Asset): void {
    this.candidates.set([]);
    void this.sight(a.inventory_number, 'manual');
  }

  protected scanned(number: string): void {
    this.scanning.set(false);
    void this.sight(number, 'manual');
  }

  async sight(heard: string, method: 'voice' | 'manual'): Promise<void> {
    this.candidates.set([]);
    try {
      const r = await firstValueFrom(
        this.api.post<SightResult>(`/stocktake/sessions/${this.session().id}/sight`, { heard, method }),
      );
      if (r.matched && r.asset) {
        const known = assetName(r.asset);
        this.push(r.already_sighted ? 'dup' : 'sighted', r.asset.inventory_number, r.already_sighted ? `Already sighted. ${known}` : `Sighted. ${known}`);
      } else if (r.candidates.length) {
        this.candidates.set(r.candidates);
        this.push('ambiguous', heard, `${r.candidates.length} assets could match. Choose one.`);
      } else {
        this.push('miss', heard, await this.whereElse(heard, method));
      }
      this.beep(r.matched && !r.already_sighted);
      this.refreshVariance();
    } catch (e: unknown) {
      const detail = e instanceof HttpErrorResponse && e.status < 500 ? e.error?.detail : null;
      this.push('miss', heard, typeof detail === 'string' ? detail : 'Not saved. Check your connection and enter it again.');
      this.beep(false);
    }
  }

  /** Why a number is not in this warehouse, as far as the inventory knows. Speech is seldom a whole number, so it is not looked up. */
  private async whereElse(code: string, method: 'voice' | 'manual'): Promise<string> {
    if (method === 'manual' && this.seesInventory) {
      try {
        const asset = await firstValueFrom(this.api.get<Asset>(`/inventory/scan/${encodeURIComponent(code)}`));
        if (asset.warehouse.id !== this.session().warehouse.id) {
          return `Not on this list. The inventory has ${asset.inventory_number} in ${asset.warehouse.name}.`;
        }
      } catch (e: unknown) {
        if (e instanceof HttpErrorResponse && e.status === 404) return 'No asset has this number. Check it and try again.';
      }
    }
    return 'No match in this warehouse.';
  }

  private push(outcome: Outcome, title: string, detail: string): void {
    this.log.update((log) => [{ id: ++this.entries, outcome, title, detail, at: new Date() }, ...log].slice(0, LOG_MAX));
  }

  private beep(ok: boolean): void {
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = ok ? 880 : 220;
      gain.gain.value = 0.08;
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
      osc.onended = () => ctx.close();
    } catch {
      // audio not available: the answer above the field already says it
    }
  }

  protected async finish(): Promise<void> {
    const missing = this.variance()?.missing.length;
    const ask = missing === undefined ? "The list hasn't loaded. Finish the count anyway?"
      : missing ? `${missing} ${missing === 1 ? 'asset is' : 'assets are'} not sighted. Finish the count anyway?` : 'You\'ve sighted everything. Finish the count?';
    if (this.closing() || !confirm(ask)) return;
    this.voice.stop();
    this.closing.set(true);
    this.error.set('');
    try {
      const s = await firstValueFrom(this.api.post<StocktakeSession>(`/stocktake/sessions/${this.session().id}/close`));
      this.finished.emit(s);
    } catch {
      this.error.set("Could not finish the count, so it's still open. Try again.");
    } finally {
      this.closing.set(false);
    }
  }
}
