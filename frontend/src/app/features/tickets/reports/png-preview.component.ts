import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideCircleAlert, lucideCopy, lucideDownload, lucideMaximize2, lucideRotateCw } from '@ng-icons/lucide';
import { TicketsApi } from '../data/tickets-api';
import { copyImage } from './clipboard';

const FEEDBACK_MS = 2500;

/** The mobile summary PNG in a phone-width frame, with Download and Copy image. */
@Component({
  selector: 'app-report-png',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideCheck, lucideCircleAlert, lucideCopy, lucideDownload, lucideMaximize2, lucideRotateCw })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="png" aria-labelledby="png-title">
      <header>
        <div>
          <h2 id="png-title">Mobile summary</h2>
          <p class="sub">{{ size() || 'PNG for phones' }}</p>
        </div>
        @if (url(); as src) {
          <a class="icon-btn full" [href]="src" target="_blank" rel="noopener" aria-label="Open the summary image at full size"
            title="Open at full size"><ng-icon name="lucideMaximize2" size="16" aria-hidden="true" /></a>
        }
      </header>

      <div class="frame" [class.busy]="loading() && url()" role="region" aria-label="Summary image preview">
        @if (url(); as src) {
          <img [src]="src" [alt]="alt()" (load)="measure($event)" />
        } @else if (error()) {
          <div class="state" role="alert">
            <ng-icon name="lucideCircleAlert" size="20" aria-hidden="true" />
            <p>{{ error() }}</p>
            <button type="button" class="btn btn-sm" (click)="retry.emit()">
              <ng-icon name="lucideRotateCw" size="14" aria-hidden="true" />Retry
            </button>
          </div>
        } @else {
          <div class="state loading" aria-hidden="true"><span class="skeleton"></span><span class="skeleton"></span><span class="skeleton"></span><span class="skeleton"></span></div>
          <p class="visually-hidden" role="status">Drawing the summary image</p>
        }
      </div>

      <div class="actions">
        <button type="button" class="btn" [disabled]="!ready()" (click)="download()">
          <ng-icon name="lucideDownload" size="15" aria-hidden="true" />Download PNG
        </button>
        <button type="button" class="btn" [disabled]="!ready()" (click)="copy()">
          <ng-icon [name]="copied() ? 'lucideCheck' : 'lucideCopy'" size="15" aria-hidden="true" />{{ copied() ? 'Copied' : 'Copy image' }}
        </button>
      </div>
      @if (message()) {<p class="status" aria-hidden="true" [class.fail]="failed()">{{ message() }}</p>}
      <p class="visually-hidden" role="status">{{ message() }}</p>
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .png {
      display: flex; flex-direction: column; gap: var(--s3); padding: var(--ta-pad);
      background: var(--card); border: 1px solid var(--line); border-radius: var(--r3); box-shadow: var(--neu-raised);
    }
    header { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s2); }
    h2 { color: var(--ink); font-size: var(--t-h2); font-weight: 600; line-height: 1.3; }
    .sub { margin: 2px 0 0; color: var(--ink-3); font-size: var(--t-small); font-feature-settings: 'calt' 0; }
    .full {
      display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--ctl-h, 36px); height: var(--ctl-h, 36px);
      border: 1px solid var(--line); border-radius: 999px; color: var(--ink-2);
      transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .full:active { transform: scale(0.94); }
    .full:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    /* the whole image, no scroll box inside the page: it is what the reader sees on a phone */
    .frame {
      padding: 6px; border-radius: 22px; background: var(--inset); border: 1px solid var(--line-strong); box-shadow: var(--neu-inset);
      transition: opacity 150ms var(--ease-out, ease-out);
    }
    .frame.busy { opacity: 0.6; transition-delay: 180ms; }
    img { display: block; width: 100%; height: auto; border-radius: 16px; }
    .state {
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--s2);
      min-height: 420px; padding: var(--s4); text-align: center; color: var(--danger);
    }
    .state p { margin: 0; color: var(--ink-2); font-size: var(--t-small); }
    .loading { align-items: stretch; justify-content: flex-start; gap: var(--s3); padding: var(--s4) var(--s3); }
    .loading span { height: 18px; border-radius: 6px; } /* shimmer comes from the global .skeleton */
    .loading span:first-child { width: 70%; height: 28px; }
    .loading span:nth-child(2) { width: 45%; height: 48px; }
    .loading span:nth-child(3) { height: 120px; }
    .loading span:nth-child(4) { height: 160px; }
    @media (prefers-reduced-motion: no-preference) {
      img { animation: img-in var(--dur-3, 420ms) var(--ease-out, ease-out) both; }
    }
    @keyframes img-in { from { opacity: 0; transform: scale(0.985); } }
    .actions { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s2); }
    .btn { gap: var(--s1); white-space: nowrap; }
    .status { margin: 0; color: var(--ink-2); font-size: var(--t-small); text-align: center; }
    .status.fail { color: var(--warn); }
    @media (hover: hover) { .full:hover { color: var(--ink); background: var(--raise); } }
    @media (pointer: coarse) { .btn { min-height: 44px; } .full { width: 44px; height: 44px; } }
    /* phones: no device frame around an image that is already phone-shaped */
    @media (max-width: 720px) {
      .png { padding: var(--s4); }
      .frame { padding: 0; border: 0; background: none; box-shadow: none; border-radius: 12px; }
      img { border-radius: 12px; }
    }
  `,
})
export class PngPreviewComponent {
  private readonly api = inject(TicketsApi);

  readonly png = input.required<Blob | null>();
  readonly filename = input.required<string>();
  readonly alt = input.required<string>();
  /** A newer image (or report) is on its way: `png` may belong to the previous query. */
  readonly loading = input(false);
  readonly error = input<string | null>(null);
  readonly retry = output<void>();

  /** Object URL for the current PNG; revoked when the PNG changes and when the preview is destroyed. */
  protected readonly url = signal<string | null>(null);
  /** Download and Copy act only on an image that matches the current filename, never on one being replaced. */
  protected readonly ready = computed(() => this.png() !== null && !this.loading());
  protected readonly size = signal('');
  protected readonly copied = signal(false);
  protected readonly failed = signal(false);
  protected readonly message = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    effect(
      (onCleanup) => {
        const blob = this.png();
        if (!blob) {
          this.url.set(null);
          return;
        }
        const url = URL.createObjectURL(blob);
        this.url.set(url);
        onCleanup(() => URL.revokeObjectURL(url));
      },
      { allowSignalWrites: true },
    );
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected measure(e: Event): void {
    const img = e.target as HTMLImageElement;
    this.size.set(`PNG, ${img.naturalWidth} x ${img.naturalHeight} px`);
  }

  protected download(): void {
    const blob = this.png();
    if (blob && this.ready()) this.api.saveBlob(blob, this.filename());
  }

  protected async copy(): Promise<void> {
    const blob = this.png();
    if (!blob || !this.ready()) return;
    const ok = await copyImage(blob);
    this.copied.set(ok);
    this.failed.set(!ok);
    this.message.set(ok ? 'Image copied. Paste it into the email' : "This browser can't copy the image. Use Download");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.copied.set(false);
      if (ok) this.message.set('');
    }, FEEDBACK_MS);
  }
}
