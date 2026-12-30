import { Component, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideScanLine, lucideTag, lucideTrash2 } from '@ng-icons/lucide';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { CountUpDirective } from '../../core/count-up.directive';
import { Asset, AssetTemplate, StorageLoan, STAGE_LABELS, STAGE_ORDER, Stage, Warehouse } from '../../core/models';
import { OrgProfileService } from '../../core/org-profile.service';
import { ReferenceService } from '../../core/reference.service';
import { PAGE_HEAD_STYLES, SEG_STYLES } from '../shared/page-styles';
import { SkeletonComponent } from '../shared/skeleton.component';
import { AssetDetailComponent } from './asset-detail.component';
import { ScanSheetComponent } from './scan-sheet.component';
import { KeyRegistryComponent } from './key-registry.component';
import { apiError } from './key-model';
import { ASSET_TYPE_LABELS, BatchSheetComponent, NewAssetSheetComponent, TemplateSheetComponent, WarehousesSheetComponent } from './inventory-sheets.component';
import { INVENTORY_STYLES } from './inventory.styles';
import { StorageLoansComponent } from './storage-loans.component';

type Tab = 'assets' | 'templates' | 'loans' | 'keys';

const CREATE_LABELS: Record<Tab, string> = { assets: 'New asset', templates: 'New template', loans: '', keys: 'New key' };

@Component({
  selector: 'app-inventory',
  standalone: true,
  imports: [
    FormsModule, NgIcon, CountUpDirective, SkeletonComponent, AssetDetailComponent, ScanSheetComponent,
    KeyRegistryComponent, NewAssetSheetComponent, TemplateSheetComponent, BatchSheetComponent, WarehousesSheetComponent, StorageLoansComponent,
  ],
  providers: [provideIcons({ lucidePlus, lucideScanLine, lucideTag, lucideTrash2 })],
  template: `
    <div class="page-head">
      <h1>Inventory</h1>
      @if (auth.can('inventory', 'manage') && createLabel()) {
        <div class="page-actions">
          <button class="btn btn-primary" (click)="create()"><ng-icon name="lucidePlus" size="18" aria-hidden="true" />{{ createLabel() }}</button>
        </div>
      }
    </div>

    <div class="tabbar">
      <div class="seg tabs" role="tablist" aria-label="Inventory sections">
        <button role="tab" [class.on]="tab() === 'assets'" [attr.aria-selected]="tab() === 'assets'" (click)="tab.set('assets')">Assets</button>
        <button role="tab" [class.on]="tab() === 'templates'" [attr.aria-selected]="tab() === 'templates'" (click)="tab.set('templates')">Templates</button>
        <button role="tab" [class.on]="tab() === 'loans'" [attr.aria-selected]="tab() === 'loans'" (click)="tab.set('loans')">
          <span class="lg">{{ org.words().storage_label }}</span><span class="sm">Loans</span>
          @if (openLoanCount()) {
            <span class="badge">{{ openLoanCount() }}</span>
          }
        </button>
        <button role="tab" [class.on]="tab() === 'keys'" [attr.aria-selected]="tab() === 'keys'" (click)="tab.set('keys')">
          Keys
          @if (openKeyCount()) {
            <span class="badge">{{ openKeyCount() }}</span>
          }
        </button>
      </div>
      @if (tab() === 'assets') {
        <div class="tab-tools">
          <input class="input tool tab-search" type="search" enterkeyhint="search" aria-label="Search assets" [(ngModel)]="q" (ngModelChange)="loadAssets()" placeholder="Search inventory #, serial, barcode" />
          <button class="btn scan-btn" (click)="scanOpen.set(true)"><ng-icon name="lucideScanLine" size="18" aria-hidden="true" />Scan</button>
          <button class="icon-btn scan-icon" (click)="scanOpen.set(true)" aria-label="Scan a barcode or RFID tag"><ng-icon name="lucideScanLine" size="20" aria-hidden="true" /></button>
        </div>
      }
    </div>

    @if (tab() === 'assets') {
      <div class="filters">
        <select class="input tool" aria-label="Warehouse" [(ngModel)]="filterWarehouse" (ngModelChange)="loadAssets()">
          <option value="">All warehouses</option>
          @for (w of warehouses(); track w.id) {
            <option [value]="w.id">{{ w.name }}</option>
          }
        </select>
        <select class="input tool" aria-label="Network" [(ngModel)]="filterNetwork" (ngModelChange)="loadAssets()">
          <option value="">All networks</option>
          @for (n of ref.networks(); track n.key) {
            <option [value]="n.key">{{ n.name }}</option>
          }
        </select>
        <select class="input tool stage-filter" aria-label="Stage" [(ngModel)]="filterStage" (ngModelChange)="loadAssets()">
          <option value="">All stages</option>
          @for (s of stages; track s) {
            <option [value]="s">{{ stageLabels[s] }}</option>
          }
        </select>
        @if (auth.can('inventory', 'manage')) {
          <button class="btn tool rooms-btn" (click)="warehousesOpen.set(true)">Warehouses</button>
        }
      </div>

      <div class="stage-rail" role="group" aria-label="Filter by stage">
        @for (s of stages; track s) {
          <button class="stage-cell" [class.active]="filterStage === s" [attr.aria-pressed]="filterStage === s" (click)="toggleStage(s)">
            <span class="stage-n mono" [appCountUp]="stageCounts()[s] ?? 0"></span>
            <span class="stage-l">{{ stageLabels[s] }}</span>
          </button>
        }
      </div>

      @if (assets(); as list) {
        <div class="card table-wrap enter-fade">
          <table class="assets stack">
            <thead>
              <tr><th>Inventory #</th><th>Network</th><th>Type and model</th><th>Stage</th><th>Warehouse</th><th>Assigned</th><th><span class="sr-only">Actions</span></th></tr>
            </thead>
            <tbody>
              @for (a of list; track a.id) {
                <tr (click)="detailAsset.set(a)">
                  <td class="c-inv mono">
                    <button class="inv-btn" (click)="$event.stopPropagation(); detailAsset.set(a)">{{ a.inventory_number }}</button>
                    @if (a.is_storage_device) {
                      <span class="storage-mark" [attr.title]="org.words().storage_title || null">{{ org.words().storage_item }}</span>
                    }
                    @if (a.barcode || a.rfid_tag) {
                      <ng-icon class="tag-mark" name="lucideTag" size="14" aria-label="Tagged" />
                    }
                  </td>
                  <td class="c-net"><span [class]="ref.networkStamp(a.network)">{{ ref.networkName(a.network) }}</span></td>
                  <td class="c-type"><span class="type">{{ typeLabels[a.asset_type] || a.asset_type }}</span><span class="model">{{ a.model }}</span></td>
                  <td class="c-stage" (click)="$event.stopPropagation()">
                    @if (auth.can('inventory', 'manage')) {
                      <select class="input stage-sel" [attr.aria-label]="'Stage of ' + a.inventory_number" [ngModel]="a.stage" (ngModelChange)="setStage(a, $event)">
                        @for (s of stages; track s) {
                          <option [value]="s">{{ stageLabels[s] }}</option>
                        }
                      </select>
                    } @else {
                      {{ stageLabels[a.stage] }}
                    }
                  </td>
                  <td class="c-wh muted">{{ a.warehouse.name }}</td>
                  <td class="c-as muted">{{ a.assigned_to || '-' }}</td>
                  <td class="c-del">
                    @if (auth.can('inventory', 'manage')) {
                      <button class="icon-btn btn-ghost" (click)="$event.stopPropagation(); remove(a)" [attr.aria-label]="'Delete ' + a.inventory_number"><ng-icon name="lucideTrash2" size="16" aria-hidden="true" /></button>
                    }
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="7" class="empty">No assets match your search and filters.</td></tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <app-skeleton [count]="6" [height]="52" />
      }
    }

    @if (tab() === 'templates') {
      <div class="tpl-grid">
        @for (t of templates(); track t.id; let i = $index) {
          <div class="card tpl enter" [style.--i]="i < 12 ? i : 12">
            <div class="tpl-head">
              <span [class]="ref.networkStamp(t.network)">{{ ref.networkName(t.network) }}</span>
              @if (t.is_project_template) {
                <span class="chip">Project: {{ t.project_name || '-' }}</span>
              }
            </div>
            <h3>{{ t.name }}</h3>
            <p class="tpl-spec mono">{{ typeLabels[t.asset_type] || t.asset_type }}, {{ t.model }}, {{ t.os }}</p>
            @if (t.notes) {
              <p class="tpl-notes">{{ t.notes }}</p>
            }
            @if (auth.can('inventory', 'manage')) {
              <div class="tpl-actions">
                <button class="btn btn-sm" (click)="tplEditing.set({ t })">Edit</button>
                <button class="btn btn-sm btn-primary" (click)="batchTpl.set(t)">Create assets</button>
              </div>
            }
          </div>
        } @empty {
          <p class="empty">No templates yet. Managers can save your standard builds here.</p>
        }
      </div>
    }

    @if (tab() === 'loans') {
      <app-storage-loans [loans]="loans()" [storageAssets]="storageAssets()" (changed)="loadLoans()" (failed)="showError($event)" />
    }

    <app-key-registry [style.display]="tab() === 'keys' ? null : 'none'" (openCount)="openKeyCount.set($event)" (failed)="showError($event)" />

    @if (error()) {
      <div class="toast enter" role="alert">{{ error() }}</div>
    }

    @if (newAssetOpen()) {
      <app-new-asset-sheet [templates]="templates()" [warehouses]="warehouses()" (closed)="newAssetOpen.set(false)" (created)="newAssetOpen.set(false); loadAssets()" (failed)="showError($event)" />
    }
    @if (tplEditing(); as te) {
      <app-template-sheet [template]="te.t" (closed)="tplEditing.set(null)" (saved)="tplEditing.set(null); loadTemplates()" (failed)="showError($event)" />
    }
    @if (batchTpl(); as bt) {
      <app-batch-sheet [template]="bt" [warehouses]="warehouses()" (closed)="batchTpl.set(null)" (created)="batchTpl.set(null); loadAssets()" (failed)="showError($event)" />
    }
    @if (warehousesOpen()) {
      <app-warehouses-sheet [warehouses]="warehouses()" (closed)="warehousesOpen.set(false)" (changed)="onWarehousesChanged()" />
    }
    @if (scanOpen()) {
      <app-scan-sheet (close)="scanOpen.set(false)" (found)="onScanFound($event)" />
    }
    @if (detailAsset(); as da) {
      <app-asset-detail [assetInput]="da" (close)="detailAsset.set(null)" (updated)="onAssetUpdated($event)" />
    }
  `,
  styles: [PAGE_HEAD_STYLES, SEG_STYLES, INVENTORY_STYLES],
})
export class InventoryComponent implements OnInit {
  protected readonly org = inject(OrgProfileService);
  private api = inject(ApiService);
  auth = inject(AuthService);
  readonly ref = inject(ReferenceService);
  private keyRegistry = viewChild.required(KeyRegistryComponent);

  stages = STAGE_ORDER;
  stageLabels = STAGE_LABELS;
  typeLabels = ASSET_TYPE_LABELS;

  tab = signal<Tab>('assets');
  createLabel = computed(() => CREATE_LABELS[this.tab()]);
  assets = signal<Asset[] | null>(null);
  private allAssets = signal<Asset[]>([]);
  warehouses = signal<Warehouse[]>([]);
  templates = signal<AssetTemplate[]>([]);
  loans = signal<StorageLoan[]>([]);
  error = signal('');
  openKeyCount = signal(0);

  q = '';
  filterWarehouse = '';
  filterNetwork = '';
  filterStage: Stage | '' = '';

  newAssetOpen = signal(false);
  scanOpen = signal(false);
  warehousesOpen = signal(false);
  detailAsset = signal<Asset | null>(null);
  tplEditing = signal<{ t: AssetTemplate | null } | null>(null);
  batchTpl = signal<AssetTemplate | null>(null);

  stageCounts = computed(() => {
    const counts: Partial<Record<Stage, number>> = {};
    for (const a of this.allAssets()) {
      counts[a.stage] = (counts[a.stage] ?? 0) + 1;
    }
    return counts;
  });
  openLoanCount = computed(() => this.loans().filter((l) => !l.returned_at).length);
  storageAssets = computed(() => this.allAssets().filter((a) => a.is_storage_device));

  private assetSeq = 0;
  private errorTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    void this.ref.load();
    this.loadWarehouses();
    this.loadAssets();
    this.loadTemplates();
    this.loadLoans();
  }

  private loadWarehouses(): void {
    this.api.get<Warehouse[]>('/inventory/warehouses').subscribe((rows) => {
      this.warehouses.set(rows);
      if (this.filterWarehouse && !rows.some((w) => String(w.id) === this.filterWarehouse)) {
        this.filterWarehouse = '';
        this.loadAssets();
      }
    });
  }

  /** The assets and the keys show the warehouse's name too. */
  onWarehousesChanged(): void {
    this.loadWarehouses();
    this.loadAssets();
    this.keyRegistry().load();
  }

  create(): void {
    const tab = this.tab();
    if (tab === 'assets') {
      this.newAssetOpen.set(true);
    } else if (tab === 'templates') {
      this.tplEditing.set({ t: null });
    } else if (tab === 'keys') {
      this.keyRegistry().editKey(null);
    }
  }

  loadAssets(): void {
    const params: Record<string, string | number | boolean> = {};
    if (this.q) params['q'] = this.q;
    if (this.filterWarehouse) params['warehouse_id'] = this.filterWarehouse;
    if (this.filterNetwork) params['network'] = this.filterNetwork;
    if (this.filterStage) params['stage'] = this.filterStage;
    // monotonic guard: only the most recent request may write the result
    const seq = ++this.assetSeq;
    this.api.get<Asset[]>('/inventory/assets', params).subscribe({
      next: (a) => seq === this.assetSeq && this.assets.set(a),
      error: (e) => {
        this.assets.set([]);
        this.showError(apiError(e, 'Could not load the assets'));
      },
    });
    this.api.get<Asset[]>('/inventory/assets').subscribe((a) => this.allAssets.set(a));
  }

  loadTemplates(): void {
    this.api.get<AssetTemplate[]>('/inventory/templates').subscribe((t) => this.templates.set(t));
  }

  loadLoans(): void {
    this.api.get<StorageLoan[]>('/inventory/loans').subscribe((l) => this.loans.set(l));
  }

  toggleStage(s: Stage): void {
    this.filterStage = this.filterStage === s ? '' : s;
    this.loadAssets();
  }

  onScanFound(asset: Asset): void {
    this.scanOpen.set(false);
    this.tab.set('assets');
    this.detailAsset.set(asset);
  }

  onAssetUpdated(asset: Asset): void {
    this.assets.update((rows) => rows && rows.map((a) => (a.id === asset.id ? asset : a)));
    this.detailAsset.set(asset);
  }

  showError(message: string): void {
    this.error.set(message);
    // reset the timer so an older dismissal can't clear a newer message early
    if (this.errorTimer) {
      clearTimeout(this.errorTimer);
    }
    this.errorTimer = setTimeout(() => this.error.set(''), 4000);
  }

  async setStage(a: Asset, stage: Stage): Promise<void> {
    try {
      await firstValueFrom(this.api.post(`/inventory/assets/${a.id}/stage`, { stage }));
      this.loadAssets();
      return;
    } catch (e) {
      // Only a 400 means "out of sequence": offer override. Any other status
      // (403 no permission, 409, 500) is a genuine error, not an override case.
      if (!(e instanceof HttpErrorResponse && e.status === 400)) {
        this.showError(apiError(e, 'Could not change the stage'));
        this.loadAssets();
        return;
      }
    }
    if (this.auth.can('inventory', 'manage') && confirm(`${STAGE_LABELS[a.stage]} to ${STAGE_LABELS[stage]} isn't the usual next step. Change the stage anyway?`)) {
      try {
        await firstValueFrom(this.api.post(`/inventory/assets/${a.id}/stage`, { stage, override: true }));
      } catch (e2) {
        this.showError(apiError(e2, 'Could not change the stage'));
      }
    }
    this.loadAssets();
  }

  async remove(a: Asset): Promise<void> {
    if (!confirm(`Delete ${a.inventory_number} and its movement history? This cannot be undone.`)) {
      return;
    }
    try {
      await firstValueFrom(this.api.delete(`/inventory/assets/${a.id}`));
      this.loadAssets();
    } catch (e) {
      this.showError(apiError(e, 'Could not delete the asset'));
    }
  }
}
