import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DomSanitizer, SafeUrl } from '@angular/platform-browser';
import { TicketSystemService } from '../../../core/ticket-system.service';
import { bookmarkletHref } from '../import/servicenow-link';
import { CardComponent } from '../ui/card.component';

/** Data sources: the "Send to SVCLand" bookmark for one-click imports from ServiceNow. */
@Component({
  selector: 'app-servicenow-button',
  standalone: true,
  imports: [CardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tk-card title="Send from ServiceNow" sub="One click in ServiceNow uploads every ticket changed since the last upload.">
      <ol class="how">
        <li>Drag this button onto your browser's bookmarks bar (Ctrl+Shift+B shows the bar):
          <a class="btn btn-sm grab" [href]="href()" (click)="$event.preventDefault(); tip.set(true)" title="Drag me to the bookmarks bar">Send to SVCLand</a></li>
        <li>Open any ServiceNow page, signed in as usual, and click that bookmark there. An SVCLand tab opens and uploads the changes.</li>
        <li>The first time, allow pop-ups for ServiceNow if the browser asks.</li>
      </ol>
      @if (tip()) {
        <p class="tip" role="status">
          This button only makes the bookmark; clicking it here does nothing. Drag it onto the bookmarks bar instead.
          If dragging does not work, <button type="button" class="linkish" (click)="copy()">copy the bookmark code</button>,
          add a new bookmark and paste it as the address (URL).
          @if (copied()) {<strong>Copied.</strong>}
        </p>
      }
    </tk-card>
  `,
  styles: `
    .how { display: grid; gap: var(--s2); margin: 0; padding-left: 1.2em; color: var(--ink-2); line-height: 1.6; }
    .grab { margin-left: var(--s2); cursor: grab; }
    .tip { margin: var(--s3) 0 0; padding: var(--s3); border: 1px solid var(--line); border-radius: var(--r2); color: var(--ink); line-height: 1.6; }
    .linkish { padding: 0; border: 0; background: none; color: var(--duty); font: inherit; text-decoration: underline; cursor: pointer; }
    strong { margin-left: var(--s1); color: var(--ok); }
  `,
})
export class ServiceNowButtonComponent {
  private readonly system = inject(TicketSystemService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly code = computed(() => bookmarkletHref(window.location.origin, this.system.incidentTypeField()));
  // the bookmark's code is this app's own, with a field name that is checked, so it may be trusted as a URL
  protected readonly href = computed<SafeUrl>(() => this.sanitizer.bypassSecurityTrustUrl(this.code()));
  protected readonly tip = signal(false);
  protected readonly copied = signal(false);

  protected copy(): void {
    navigator.clipboard?.writeText(this.code()).then(() => this.copied.set(true), () => this.copied.set(false));
  }
}
