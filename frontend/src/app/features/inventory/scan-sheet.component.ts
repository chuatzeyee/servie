import { Component, ElementRef, EventEmitter, OnDestroy, Output, inject, signal, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCamera, lucideX } from '@ng-icons/lucide';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AssetLite } from './asset-detail.component';
import { SHEET_STYLES } from '../shared/sheet';
import { SheetDragDirective } from '../../core/sheet-drag.directive';
import { SHEET_LEAVE } from '../shared/sheet-leave';

// BarcodeDetector is Chrome/Edge/Android-only; manual entry is the
// universal fallback and also serves USB/Bluetooth scanner guns (keyboard wedge).
declare class BarcodeDetector {
  constructor(opts?: { formats?: string[] });
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
  static getSupportedFormats(): Promise<string[]>;
}

@Component({
  selector: 'app-scan-sheet',
  standalone: true,
  animations: [SHEET_LEAVE],
  host: { '[@sheet]': '' },
  imports: [FormsModule, NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucideCamera, lucideX })],
  template: `
    <div class="scrim" (click)="close.emit()"></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Scan asset" appSheetDrag (dismiss)="close.emit()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <div class="sheet-head">
        <h2>Scan asset</h2>
        <button class="sheet-x" (click)="close.emit()" aria-label="Close"><ng-icon name="lucideX" size="18" aria-hidden="true" /></button>
      </div>

      @if (cameraSupported()) {
        <div class="viewport" [class.off]="!cameraOn()">
          <video #video autoplay playsinline muted></video>
          @if (!cameraOn()) {
            <button class="btn btn-primary cam-btn" (click)="startCamera()">
              @if (camError()) {
                Try the camera again
              } @else {
                <ng-icon name="lucideCamera" size="16" aria-hidden="true" /> Start camera
              }
            </button>
          } @else {
            <div class="reticle"></div>
          }
        </div>
        @if (camError()) {
          <p class="alert">{{ camError() }}</p>
        }
      } @else {
        <p class="hint">
          This browser can't scan with the camera. Type the code below, or use a
          scanner gun to fill it in for you.
        </p>
      }

      <form class="manual" (submit)="lookup(manual); $event.preventDefault()">
        <input
          class="input mono"
          [(ngModel)]="manual"
          name="code"
          aria-label="Barcode, RFID tag or inventory number"
          placeholder="Barcode, RFID tag or inventory #"
          enterkeyhint="search"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          autofocus
        />
        <button class="btn btn-primary" type="submit" [disabled]="!manual.trim() || busy()">
          {{ busy() ? 'Looking up' : 'Find' }}
        </button>
      </form>

      @if (miss()) {
        <p class="alert">{{ miss() }}</p>
      }
      @if (lastHit(); as hit) {
        <p class="hit">
          Found <span class="mono">{{ hit.inventory_number }}</span>. Opening it now.
        </p>
      }
    </div>
  `,
  styles: [
    SHEET_STYLES,
    `
      .viewport {
        position: relative;
        aspect-ratio: 4 / 3;
        border-radius: var(--r2);
        overflow: hidden;
        background: #000;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      video {
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
      .viewport.off video {
        display: none;
      }
      .cam-btn {
        position: absolute;
      }
      .reticle {
        position: absolute;
        inset: 18% 12%;
        border: 2px solid rgba(240, 236, 228, 0.6);
        border-radius: var(--r2);
        pointer-events: none;
      }
      .hint {
        color: var(--ink-3);
        font-size: 14px;
        margin: 0;
      }
      .manual {
        display: flex;
        gap: var(--s2);
      }
      .manual .input {
        flex: 1;
        min-width: 0;
      }
      .alert {
        color: var(--danger);
        font-size: 14px;
        margin: 0;
      }
      .hit {
        color: var(--ok);
        font-size: 14px;
        margin: 0;
      }
    `,
  ],
})
export class ScanSheetComponent implements OnDestroy {
  private api = inject(ApiService);

  @Output() close = new EventEmitter<void>();
  @Output() found = new EventEmitter<AssetLite>();

  video = viewChild<ElementRef<HTMLVideoElement>>('video');

  manual = '';
  busy = signal(false);
  miss = signal('');
  lastHit = signal<AssetLite | null>(null);
  cameraOn = signal(false);
  camError = signal('');
  cameraSupported = signal(typeof BarcodeDetector !== 'undefined' && !!navigator.mediaDevices);

  private stream: MediaStream | null = null;
  private scanTimer: ReturnType<typeof setInterval> | null = null;
  private destroyed = false;
  private lastMissCode = '';

  async startCamera() {
    this.camError.set('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      const vid = this.video()?.nativeElement;
      if (this.destroyed || !vid) {
        // sheet was closed while the permission prompt was open
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      vid.srcObject = stream;
      this.cameraOn.set(true);
      const detector = new BarcodeDetector();
      this.scanTimer = setInterval(async () => {
        if (this.busy() || vid.readyState < 2) return;
        try {
          const codes = await detector.detect(vid);
          const raw = codes[0]?.rawValue?.trim();
          if (raw && raw !== this.lastMissCode) {
            await this.lookup(raw);
          }
        } catch {
          // detection errors are transient; keep polling
        }
      }, 400);
    } catch {
      this.camError.set('Could not start the camera. Allow it in your browser, or type the code below.');
    }
  }

  async lookup(code: string) {
    const c = code.trim();
    if (!c) return;
    this.busy.set(true);
    this.miss.set('');
    try {
      const asset = await firstValueFrom(
        this.api.get<AssetLite>(`/inventory/scan/${encodeURIComponent(c)}`),
      );
      this.lastHit.set(asset);
      this.stopCamera();
      setTimeout(() => this.found.emit(asset), 350);
    } catch {
      this.lastMissCode = c;
      this.miss.set(`No asset matches "${c}". Check the code and try again.`);
    } finally {
      this.busy.set(false);
    }
  }

  private stopCamera() {
    if (this.scanTimer) {
      clearInterval(this.scanTimer);
      this.scanTimer = null;
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.cameraOn.set(false);
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.stopCamera();
  }
}
