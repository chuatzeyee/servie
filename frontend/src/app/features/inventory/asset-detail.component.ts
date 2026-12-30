import { DatePipe } from '@angular/common';
import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowDownLeft, lucideArrowRight, lucideArrowUpRight, lucideCircle, lucideEye, lucidePlus, lucideTag, lucideUser, lucideWarehouse, lucideX } from '@ng-icons/lucide';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { Asset, STAGE_LABELS } from '../../core/models';
import { OrgProfileService } from '../../core/org-profile.service';
import { ReferenceService } from '../../core/reference.service';
import { SHEET_STYLES } from '../shared/sheet';
import { SheetDragDirective } from '../../core/sheet-drag.directive';
import { SHEET_LEAVE } from '../shared/sheet-leave';
import { ASSET_TYPE_LABELS } from './inventory-sheets.component';

export type AssetLite = Asset;

interface Movement {
  id: number;
  kind: string;
  actor: { full_name: string } | null;
  from_value: string;
  to_value: string;
  note: string;
  at: string;
}

const KIND_META: Record<string, { icon: string; label: string }> = {
  created: { icon: 'lucidePlus', label: 'Created' },
  stage: { icon: 'lucideArrowRight', label: 'Stage' },
  warehouse: { icon: 'lucideWarehouse', label: 'Moved' },
  assigned: { icon: 'lucideUser', label: 'Assigned' },
  loan_out: { icon: 'lucideArrowUpRight', label: 'Loaned out' },
  loan_return: { icon: 'lucideArrowDownLeft', label: 'Returned' },
  sighted: { icon: 'lucideEye', label: 'Sighted' },
  tagged: { icon: 'lucideTag', label: 'Tagged' },
};

@Component({
  selector: 'app-asset-detail',
  standalone: true,
  animations: [SHEET_LEAVE],
  host: { '[@sheet]': '' },
  imports: [DatePipe, FormsModule, NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucideArrowDownLeft, lucideArrowRight, lucideArrowUpRight, lucideCircle, lucideEye, lucidePlus, lucideTag, lucideUser, lucideWarehouse, lucideX })],
  template: `
    <div class="scrim" (click)="close.emit()"></div>
    <div class="sheet side" role="dialog" aria-modal="true" [attr.aria-label]="'Asset ' + asset.inventory_number" appSheetDrag (dismiss)="close.emit()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <div class="sheet-head">
        <div>
          <h2 class="mono">{{ asset.inventory_number }}</h2>
          <p class="sub">
            {{ typeLabels[asset.asset_type] || asset.asset_type }}, {{ asset.model || 'no model' }}
            @if (asset.is_storage_device) {
              <span class="storage">{{ org.words().storage_item }}</span>
            }
          </p>
        </div>
        <button class="sheet-x" (click)="close.emit()" aria-label="Close"><ng-icon name="lucideX" size="18" aria-hidden="true" /></button>
      </div>

      <div class="facts">
        <div class="fact">
          <span class="f-label">Network</span>
          <span [class]="ref.networkStamp(asset.network)">{{ ref.networkName(asset.network) }}</span>
        </div>
        <div class="fact">
          <span class="f-label">Stage</span>
          <span>{{ stageLabels[asset.stage] }}</span>
        </div>
        <div class="fact">
          <span class="f-label">Warehouse</span>
          <span>{{ asset.warehouse.name }}</span>
        </div>
        <div class="fact">
          <span class="f-label">Assigned</span>
          <span>{{ asset.assigned_to || 'Unassigned' }}</span>
        </div>
        <div class="fact">
          <span class="f-label">Serial</span>
          <span class="mono f-small">{{ asset.serial_number || 'None' }}</span>
        </div>
        <div class="fact">
          <span class="f-label">OS</span>
          <span class="f-small">{{ asset.os || 'None' }}</span>
        </div>
      </div>

      <div class="tags card">
        <div class="tag-row">
          <span class="f-label">Barcode</span>
          @if (auth.can('inventory', 'manage')) {
            <input
              class="input tag-in mono"
              [(ngModel)]="barcode"
              aria-label="Barcode"
              placeholder="Scan or type"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
            />
          } @else {
            <span class="mono">{{ asset.barcode || 'None' }}</span>
          }
        </div>
        <div class="tag-row">
          <span class="f-label">RFID tag</span>
          @if (auth.can('inventory', 'manage')) {
            <input
              class="input tag-in mono"
              [(ngModel)]="rfid"
              aria-label="RFID tag"
              placeholder="Tap reader or type"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
            />
          } @else {
            <span class="mono">{{ asset.rfid_tag || 'None' }}</span>
          }
        </div>
        @if (auth.can('inventory', 'manage') && (barcode !== asset.barcode || rfid !== asset.rfid_tag)) {
          <div class="tag-actions">
            <button class="btn btn-primary" (click)="saveTags()" [disabled]="saving()">
              {{ saving() ? 'Saving' : 'Save tags' }}
            </button>
          </div>
        }
        @if (tagError()) {
          <p class="alert">{{ tagError() }}</p>
        }
      </div>

      <h3>Movement history</h3>
      @if (loading()) {
        <p class="hint">Loading history</p>
      } @else if (movements().length === 0) {
        <p class="hint">No movements yet.</p>
      } @else {
        <div class="timeline">
          @for (m of movements(); track m.id) {
            <div class="move">
              <span class="m-icon" [attr.data-k]="m.kind"><ng-icon [name]="icon(m.kind)" size="15" aria-hidden="true" /></span>
              <div class="m-body">
                <span class="m-line">
                  <strong>{{ label(m.kind) }}</strong>
                  @if (m.kind === 'stage' || m.kind === 'warehouse') {
                    {{ m.from_value || '?' }} to {{ m.to_value }}
                  } @else if (m.kind === 'assigned') {
                    @if (m.to_value) {
                      to {{ m.to_value }}
                    } @else {
                      cleared ({{ m.from_value }})
                    }
                  } @else if (m.kind === 'loan_out') {
                    to {{ m.to_value }}
                  } @else if (m.kind === 'loan_return') {
                    from {{ m.from_value }}
                  } @else if (m.kind === 'sighted') {
                    at {{ m.to_value }}
                  } @else {
                    {{ m.to_value }}
                  }
                </span>
                <span class="m-meta">
                  <span>{{ m.at | date: 'd MMM y, HH:mm' }}</span>
                  @if (m.actor) {
                    <span>{{ m.actor.full_name }}</span>
                  }
                  @if (m.note) {
                    <span>{{ m.note }}</span>
                  }
                </span>
              </div>
            </div>
          }
        </div>
      }
    </div>
  `,
  styles: [
    SHEET_STYLES,
    `
      .sheet-head h2 {
        font-size: 22px;
        font-weight: 700;
      }
      .sub {
        color: var(--ink-3);
        margin: 4px 0 0;
        font-size: 14px;
      }
      .storage {
        font-size: 12px;
        padding: 1px 6px;
        border-radius: 99px;
        background: var(--amber-tint);
        border: 1px solid var(--amber);
        margin-left: 6px;
      }
      .facts {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: var(--s2) var(--s4);
      }
      .fact {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 2px;
      }
      .f-label {
        color: var(--ink-3);
        font-size: 12px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.06em;
      }
      .f-small {
        font-size: 13px;
      }
      .tags {
        padding: var(--s3);
        display: flex;
        flex-direction: column;
        gap: var(--s2);
      }
      .tag-row {
        display: grid;
        grid-template-columns: 80px 1fr;
        align-items: center;
        gap: var(--s2);
      }
      .tag-in {
        min-height: 44px;
        font-size: 16px;
      }
      .tag-actions {
        display: flex;
        justify-content: flex-end;
      }
      .alert {
        color: var(--danger);
        font-size: 13px;
        margin: 0;
      }
      h3 {
        font-size: 15px;
        font-weight: 600;
        margin: var(--s2) 0 0;
      }
      .hint {
        color: var(--ink-3);
        font-size: 14px;
      }
      .timeline {
        display: flex;
        flex-direction: column;
      }
      .move {
        display: flex;
        gap: var(--s3);
        padding: var(--s2) 0;
        border-bottom: 1px solid var(--line-soft);
      }
      .move:last-child {
        border-bottom: none;
      }
      .m-icon {
        width: 32px;
        height: 32px;
        border-radius: 99px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: var(--raise);
        border: 1px solid var(--line);
        flex: none;
        font-size: 14px;
      }
      .m-icon[data-k='loan_out'],
      .m-icon[data-k='stage'] {
        color: var(--duty);
      }
      .m-icon[data-k='sighted'] {
        color: var(--ok);
      }
      .m-body {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
      .m-line {
        font-size: 14px;
        color: var(--ink-2);
      }
      .m-line strong {
        color: var(--ink);
        font-weight: 600;
      }
      .m-meta {
        display: flex;
        flex-wrap: wrap;
        column-gap: var(--s3);
        color: var(--ink-3);
        font-size: 12px;
      }
    `,
  ],
})
export class AssetDetailComponent {
  protected readonly org = inject(OrgProfileService);
  private api = inject(ApiService);
  auth = inject(AuthService);
  readonly ref = inject(ReferenceService);

  @Input({ required: true }) set assetInput(a: AssetLite) {
    this.asset = a;
    this.barcode = a.barcode;
    this.rfid = a.rfid_tag;
    void this.loadMovements();
  }
  @Output() close = new EventEmitter<void>();
  @Output() updated = new EventEmitter<AssetLite>();

  asset!: AssetLite;
  stageLabels = STAGE_LABELS;
  typeLabels = ASSET_TYPE_LABELS;
  barcode = '';
  rfid = '';
  movements = signal<Movement[]>([]);
  loading = signal(false);
  saving = signal(false);
  tagError = signal('');

  async loadMovements() {
    this.loading.set(true);
    try {
      this.movements.set(
        await firstValueFrom(this.api.get<Movement[]>(`/inventory/assets/${this.asset.id}/movements`)),
      );
    } catch {
      this.movements.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  async saveTags() {
    this.saving.set(true);
    this.tagError.set('');
    try {
      const updated = await firstValueFrom(
        this.api.patch<AssetLite>(`/inventory/assets/${this.asset.id}`, {
          barcode: this.barcode.trim(),
          rfid_tag: this.rfid.trim(),
        }),
      );
      this.asset = updated;
      this.barcode = updated.barcode;
      this.rfid = updated.rfid_tag;
      this.updated.emit(updated);
      await this.loadMovements();
    } catch {
      this.tagError.set('Could not save the tags. Try again.');
    } finally {
      this.saving.set(false);
    }
  }

  icon(kind: string): string {
    return KIND_META[kind]?.icon ?? 'lucideCircle';
  }

  label(kind: string): string {
    return KIND_META[kind]?.label ?? kind;
  }
}
