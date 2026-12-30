import {
  Component, ElementRef, Injector, OnInit, afterNextRender, computed, inject, input, output, signal, viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable, firstValueFrom } from 'rxjs';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePencil, lucideX } from '@ng-icons/lucide';
import { ApiService } from '../../core/api.service';
import { AssetTemplate, Warehouse } from '../../core/models';
import { OrgProfileService } from '../../core/org-profile.service';
import { ReferenceService } from '../../core/reference.service';
import { SHEET_STYLES } from '../shared/sheet';
import { SheetDragDirective } from '../../core/sheet-drag.directive';
import { SHEET_LEAVE } from '../shared/sheet-leave';
import { apiError } from './key-model';
import { ListFieldComponent } from './list-field.component';

const FORM_STYLES = `
  .sheet { width: min(560px, calc(100vw - 32px)); }
  .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s3); }
  .span2 { grid-column: span 2; }
  .sheet-foot { display: flex; justify-content: flex-end; gap: var(--s2); padding-top: var(--s2); }
  .note { font-size: 13.5px; color: var(--ink-3); margin: 0; }
  .check { display: flex; align-items: center; gap: var(--s2); font-size: 15px; min-height: 44px; }
  .check input { width: 18px; height: 18px; accent-color: var(--duty); }
  @media (max-width: 600px) {
    .sheet { width: 100%; }
    .form-grid { grid-template-columns: 1fr; }
    .span2 { grid-column: auto; }
    .sheet-foot .btn { flex: 1; }
  }
`;

export const ASSET_TYPES = ['desktop', 'laptop', 'monitor', 'printer', 'storage', 'peripheral', 'other'];
export const ASSET_TYPE_LABELS: Record<string, string> = {
  desktop: 'Desktop', laptop: 'Laptop', monitor: 'Monitor', printer: 'Printer',
  storage: 'Storage', peripheral: 'Peripheral', other: 'Other',
};

/** Register one asset, optionally pre-filled from a saved template. */
@Component({
  selector: 'app-new-asset-sheet',
  standalone: true,
  animations: [SHEET_LEAVE],
  host: { '[@sheet]': '' },
  imports: [FormsModule, ListFieldComponent, NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucideX })],
  template: `
    <div class="scrim" (click)="closed.emit()"></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="New asset" appSheetDrag (dismiss)="closed.emit()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <div class="sheet-head">
        <h2>New asset</h2>
        <button class="sheet-x" (click)="closed.emit()" aria-label="Close"><ng-icon name="lucideX" size="18" aria-hidden="true" /></button>
      </div>
      @if (templates().length) {
        <div>
          <label class="field" for="a-tpl">Start from a saved template</label>
          <select id="a-tpl" class="input" [ngModel]="null" (ngModelChange)="applyTemplate($event)">
            <option [ngValue]="null">None (blank)</option>
            @for (t of templates(); track t.id) {
              <option [ngValue]="t.id">{{ t.name }}</option>
            }
          </select>
        </div>
      }
      <div class="form-grid">
        <div><label class="field" for="a-inv">Inventory #</label><input id="a-inv" class="input mono" [(ngModel)]="d.inventory_number" [placeholder]="'e.g. ' + org.words().example_asset" autocapitalize="characters" autocorrect="off" spellcheck="false" /></div>
        <div><label class="field" for="a-ser">Serial #</label><input id="a-ser" class="input mono" [(ngModel)]="d.serial_number" autocapitalize="characters" autocorrect="off" spellcheck="false" /></div>
        <app-list-field list="networks" fieldId="a-net" [value]="network" (picked)="d.network = $event" />
        <div>
          <label class="field" for="a-type">Type</label>
          <select id="a-type" class="input" [(ngModel)]="d.asset_type">
            @for (t of types; track t) {
              <option [value]="t">{{ typeLabels[t] }}</option>
            }
          </select>
        </div>
        <div><label class="field" for="a-model">Model</label><input id="a-model" class="input" [(ngModel)]="d.model" placeholder="e.g. Dell Pro Max" /></div>
        <div><label class="field" for="a-os">OS</label><input id="a-os" class="input" [(ngModel)]="d.os" placeholder="e.g. Windows 11" /></div>
        <div>
          <label class="field" for="a-wh">Warehouse</label>
          <select id="a-wh" class="input" [(ngModel)]="d.warehouse_id">
            @for (w of warehouses(); track w.id) {
              <option [value]="w.id">{{ w.name }}</option>
            }
          </select>
        </div>
        <div><label class="field" for="a-to">Assigned to</label><input id="a-to" class="input" [(ngModel)]="d.assigned_to" placeholder="User or project" /></div>
        <div><label class="field" for="a-bc">Barcode</label><input id="a-bc" class="input mono" [(ngModel)]="d.barcode" placeholder="Scan or type" autocapitalize="off" autocorrect="off" spellcheck="false" /></div>
        <div><label class="field" for="a-rf">RFID tag</label><input id="a-rf" class="input mono" [(ngModel)]="d.rfid_tag" placeholder="Tap reader or type" autocapitalize="off" autocorrect="off" spellcheck="false" /></div>
      </div>
      @if (org.words().storage_note; as note) {
        <p class="note">{{ note }}</p>
      }
      <div class="sheet-foot">
        <button class="btn" (click)="closed.emit()">Cancel</button>
        <button class="btn btn-primary" (click)="create()" [disabled]="!d.inventory_number || !network || busy()">Create</button>
      </div>
    </div>
  `,
  styles: [SHEET_STYLES, FORM_STYLES],
})
export class NewAssetSheetComponent implements OnInit {
  protected readonly org = inject(OrgProfileService);
  private api = inject(ApiService);
  private ref = inject(ReferenceService);
  readonly templates = input<AssetTemplate[]>([]);
  readonly warehouses = input<Warehouse[]>([]);
  readonly closed = output<void>();
  readonly created = output<void>();
  readonly failed = output<string>();

  types = ASSET_TYPES;
  typeLabels = ASSET_TYPE_LABELS;
  busy = signal(false);
  d = {
    inventory_number: '', serial_number: '', asset_type: 'desktop', model: '', os: '',
    network: '', warehouse_id: 0, assigned_to: '', barcode: '', rfid_tag: '', notes: '',
  };

  /** The first network until one is chosen; empty while there is none. */
  get network(): string {
    return this.d.network || (this.ref.networks()[0]?.key ?? '');
  }

  ngOnInit(): void {
    this.d = { ...this.d, warehouse_id: this.warehouses()[0]?.id ?? 0 };
  }

  applyTemplate(id: number | null): void {
    const tpl = this.templates().find((t) => t.id === id);
    if (tpl) {
      this.d = { ...this.d, network: tpl.network, asset_type: tpl.asset_type, model: tpl.model, os: tpl.os };
    }
  }

  async create(): Promise<void> {
    this.busy.set(true);
    try {
      await firstValueFrom(
        this.api.post('/inventory/assets', {
          ...this.d,
          network: this.network,
          // a property of the thing, not a choice
          is_storage_device: this.d.asset_type === 'storage',
          warehouse_id: Number(this.d.warehouse_id),
        }),
      );
      this.created.emit();
    } catch (e) {
      this.failed.emit(apiError(e, 'Could not create the asset'));
    } finally {
      this.busy.set(false);
    }
  }
}

/** Create or edit a standard build template (null template = new). */
@Component({
  selector: 'app-template-sheet',
  standalone: true,
  animations: [SHEET_LEAVE],
  host: { '[@sheet]': '' },
  imports: [FormsModule, ListFieldComponent, NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucideX })],
  template: `
    <div class="scrim" (click)="closed.emit()"></div>
    <div class="sheet" role="dialog" aria-modal="true" [attr.aria-label]="title" appSheetDrag (dismiss)="closed.emit()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <div class="sheet-head">
        <h2>{{ title }}</h2>
        <button class="sheet-x" (click)="closed.emit()" aria-label="Close"><ng-icon name="lucideX" size="18" aria-hidden="true" /></button>
      </div>
      <div class="form-grid">
        <div class="span2"><label class="field" for="t-name">Name</label><input id="t-name" class="input" [(ngModel)]="d.name" [placeholder]="'e.g. Dell Pro Max, Win11' + (network && ', ' + ref.networkName(network))" /></div>
        <app-list-field list="networks" fieldId="t-net" [value]="network" (picked)="d.network = $event" />
        <div>
          <label class="field" for="t-type">Type</label>
          <select id="t-type" class="input" [(ngModel)]="d.asset_type">
            @for (t of types; track t) {
              <option [value]="t">{{ typeLabels[t] }}</option>
            }
          </select>
        </div>
        <div><label class="field" for="t-model">Model</label><input id="t-model" class="input" [(ngModel)]="d.model" /></div>
        <div><label class="field" for="t-os">OS</label><input id="t-os" class="input" [(ngModel)]="d.os" /></div>
        <div class="span2"><label class="field" for="t-notes">Notes</label><input id="t-notes" class="input" [(ngModel)]="d.notes" /></div>
      </div>
      <label class="check"><input type="checkbox" [(ngModel)]="d.is_project_template" /> Project endpoint template</label>
      @if (d.is_project_template) {
        <input class="input" [(ngModel)]="d.project_name" placeholder="Project name" aria-label="Project name" />
      }
      <div class="sheet-foot">
        <button class="btn" (click)="closed.emit()">Cancel</button>
        <button class="btn btn-primary" (click)="save()" [disabled]="!d.name || !network || busy()">Save</button>
      </div>
    </div>
  `,
  styles: [SHEET_STYLES, FORM_STYLES],
})
export class TemplateSheetComponent implements OnInit {
  private api = inject(ApiService);
  protected ref = inject(ReferenceService);
  readonly template = input<AssetTemplate | null>(null);
  readonly closed = output<void>();
  readonly saved = output<void>();
  readonly failed = output<string>();

  types = ASSET_TYPES;
  typeLabels = ASSET_TYPE_LABELS;
  busy = signal(false);
  d = {
    name: '', network: '', asset_type: 'desktop', model: '', os: '',
    notes: '', is_project_template: false, project_name: '',
  };

  /** The first network until one is chosen; empty while there is none. */
  get network(): string {
    return this.d.network || (this.ref.networks()[0]?.key ?? '');
  }

  get title(): string {
    return this.template() ? 'Edit template' : 'New template';
  }

  ngOnInit(): void {
    const t = this.template();
    if (t) {
      this.d = {
        name: t.name, network: t.network, asset_type: t.asset_type, model: t.model, os: t.os,
        notes: t.notes, is_project_template: t.is_project_template, project_name: t.project_name,
      };
    }
  }

  async save(): Promise<void> {
    const id = this.template()?.id;
    const body = { ...this.d, network: this.network };
    this.busy.set(true);
    try {
      await firstValueFrom(
        id ? this.api.put(`/inventory/templates/${id}`, body) : this.api.post('/inventory/templates', body),
      );
      this.saved.emit();
    } catch (e) {
      this.failed.emit(apiError(e, 'Could not save the template'));
    } finally {
      this.busy.set(false);
    }
  }
}

/** Create many assets from one template: one inventory number per line. */
@Component({
  selector: 'app-batch-sheet',
  standalone: true,
  animations: [SHEET_LEAVE],
  host: { '[@sheet]': '' },
  imports: [FormsModule, NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucideX })],
  template: `
    <div class="scrim" (click)="closed.emit()"></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Create assets" appSheetDrag (dismiss)="closed.emit()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <div class="sheet-head">
        <h2>Create assets</h2>
        <button class="sheet-x" (click)="closed.emit()" aria-label="Close"><ng-icon name="lucideX" size="18" aria-hidden="true" /></button>
      </div>
      <p class="note">From {{ template().name }}</p>
      <div>
        <label class="field" for="b-wh">Warehouse</label>
        <select id="b-wh" class="input" [(ngModel)]="warehouseId">
          @for (w of warehouses(); track w.id) {
            <option [value]="w.id">{{ w.name }}</option>
          }
        </select>
      </div>
      <div>
        <label class="field" for="b-nums">Inventory numbers, one per line</label>
        <textarea id="b-nums" class="input mono" rows="6" [ngModel]="numbers()" (ngModelChange)="numbers.set($event)" [placeholder]="org.words().example_asset + '\\n' + org.words().example_next_asset" autocapitalize="characters" autocorrect="off" spellcheck="false"></textarea>
      </div>
      <div class="sheet-foot">
        <button class="btn" (click)="closed.emit()">Cancel</button>
        <button class="btn btn-primary" (click)="run()" [disabled]="!count() || busy()">Create {{ count() }} asset{{ count() === 1 ? '' : 's' }}</button>
      </div>
    </div>
  `,
  styles: [SHEET_STYLES, FORM_STYLES],
})
export class BatchSheetComponent implements OnInit {
  protected readonly org = inject(OrgProfileService);
  private api = inject(ApiService);
  readonly template = input.required<AssetTemplate>();
  readonly warehouses = input<Warehouse[]>([]);
  readonly closed = output<void>();
  readonly created = output<void>();
  readonly failed = output<string>();

  warehouseId: number | '' = '';
  numbers = signal('');
  busy = signal(false);
  private lines = computed(() => this.numbers().split('\n').map((l) => l.trim()).filter(Boolean));
  count = computed(() => this.lines().length);

  ngOnInit(): void {
    this.warehouseId = this.warehouses()[0]?.id ?? '';
  }

  async run(): Promise<void> {
    this.busy.set(true);
    try {
      await firstValueFrom(
        this.api.post(`/inventory/assets/from-template/${this.template().id}`, {
          warehouse_id: Number(this.warehouseId),
          inventory_numbers: this.lines(),
        }),
      );
      this.created.emit();
    } catch (e) {
      this.failed.emit(apiError(e, 'Could not create the assets'));
    } finally {
      this.busy.set(false);
    }
  }
}

/** The warehouses: a list, or the form of the one being added or edited. */
@Component({
  selector: 'app-warehouses-sheet',
  standalone: true,
  animations: [SHEET_LEAVE],
  host: { '[@sheet]': '' },
  imports: [FormsModule, ListFieldComponent, NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucidePencil, lucideX })],
  template: `
    <div class="scrim" (click)="closed.emit()"></div>
    <div class="sheet" role="dialog" aria-modal="true" [attr.aria-label]="title()" appSheetDrag (dismiss)="closed.emit()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <div class="sheet-head">
        <h2 #heading tabindex="-1">{{ title() }}</h2>
        <button class="sheet-x" (click)="closed.emit()" aria-label="Close"><ng-icon name="lucideX" size="18" aria-hidden="true" /></button>
      </div>
      @if (editing(); as ed) {
        <div class="form-grid">
          <div class="span2"><label class="field" for="w-name">Name</label><input id="w-name" class="input" maxlength="120" autocomplete="off" [(ngModel)]="d.name" /></div>
          <app-list-field list="sites" fieldId="w-site" [value]="site" (picked)="d.building = $event" />
          <div><label class="field" for="w-room">Room</label><input id="w-room" class="input" maxlength="60" autocomplete="off" [(ngModel)]="d.room" /></div>
          <div class="span2"><label class="field" for="w-note">Note</label><input id="w-note" class="input" maxlength="300" autocomplete="off" [(ngModel)]="d.note" /></div>
        </div>
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
        <div class="sheet-foot">
          @if (ed.warehouse) {
            <button class="btn btn-danger del" (click)="remove(ed.warehouse)" [disabled]="busy()">Delete</button>
          }
          <button class="btn" (click)="show(null)">Cancel</button>
          <button class="btn btn-primary" (click)="save(ed.warehouse)" [disabled]="!d.name.trim() || !site || busy()">Save</button>
        </div>
      } @else {
        <ul class="rooms">
          @for (w of warehouses(); track w.id) {
            <li>
              <span class="room"><span class="room-name">{{ w.name }}</span><span class="room-at">{{ w.building }}{{ w.room && ', ' + w.room }}</span></span>
              <button class="icon-btn" (click)="show({ warehouse: w })" [attr.aria-label]="'Edit ' + w.name"><ng-icon name="lucidePencil" size="16" aria-hidden="true" /></button>
            </li>
          } @empty {
            <li class="note">No warehouses yet. Add the first place where you keep assets.</li>
          }
        </ul>
        <div class="sheet-foot">
          <button class="btn btn-primary" (click)="show({ warehouse: null })">New warehouse</button>
        </div>
      }
    </div>
  `,
  styles: [SHEET_STYLES, FORM_STYLES, `
    h2:focus { outline: none; }
    .del { margin-right: auto; }
    .error { margin: 0; font-size: 13.5px; color: var(--danger); }
    .rooms { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: var(--r2); }
    .rooms li { display: flex; align-items: center; gap: var(--s3); padding: var(--s2) var(--s3); min-height: 56px; border-bottom: 1px solid var(--line-soft); }
    .rooms li:last-child { border-bottom: 0; }
    .room { flex: 1; min-width: 0; display: flex; flex-direction: column; overflow-wrap: anywhere; }
    .room-name { font-weight: 500; }
    .room-at { font-size: 13px; color: var(--ink-3); }
    .rooms .icon-btn { flex: none; width: 44px; height: 44px; }
  `],
})
export class WarehousesSheetComponent {
  private api = inject(ApiService);
  private ref = inject(ReferenceService);
  private injector = inject(Injector);
  private heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  readonly warehouses = input<Warehouse[]>([]);
  readonly closed = output<void>();
  readonly changed = output<void>();

  /** The open form; without a warehouse it adds one. */
  editing = signal<{ warehouse: Warehouse | null } | null>(null);
  title = computed(() => {
    const ed = this.editing();
    return !ed ? 'Warehouses' : ed.warehouse ? 'Edit warehouse' : 'New warehouse';
  });
  busy = signal(false);
  error = signal('');
  d = { name: '', building: '', room: '', note: '' };

  /** The first site until one is chosen; empty while there is none. */
  get site(): string {
    return this.d.building || (this.ref.sites()[0]?.name ?? '');
  }

  show(form: { warehouse: Warehouse | null } | null): void {
    const { name, building, room, note } = form?.warehouse ?? { name: '', building: '', room: '', note: '' };
    this.d = { name, building, room, note };
    this.error.set('');
    this.editing.set(form);
    // the button that was pressed is gone, and the focus with it
    afterNextRender(() => this.heading().nativeElement.focus(), { injector: this.injector });
  }

  save(warehouse: Warehouse | null): Promise<void> {
    const body = { ...this.d, name: this.d.name.trim(), building: this.site };
    return this.run(
      warehouse ? this.api.patch(`/inventory/warehouses/${warehouse.id}`, body) : this.api.post('/inventory/warehouses', body),
      'Could not save the warehouse',
    );
  }

  async remove(warehouse: Warehouse): Promise<void> {
    if (confirm(`Delete the warehouse ${warehouse.name}? This cannot be undone.`)) {
      await this.run(this.api.delete(`/inventory/warehouses/${warehouse.id}`), 'Could not delete the warehouse');
    }
  }

  private async run(request: Observable<unknown>, failed: string): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await firstValueFrom(request);
      this.changed.emit();
      this.show(null);
    } catch (e) {
      this.error.set(apiError(e, failed));
    } finally {
      this.busy.set(false);
    }
  }
}
