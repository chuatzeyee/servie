import { Component, DestroyRef, OnInit, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePencil } from '@ng-icons/lucide';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { Warehouse } from '../../core/models';
import { ReferenceService } from '../../core/reference.service';
import { SEG_STYLES } from '../shared/page-styles';
import { SkeletonComponent } from '../shared/skeleton.component';
import { KeyEditSheetComponent, KeyIssueSheetComponent } from './key-sheets.component';
import { WarehouseKey, apiError } from './key-model';
import { KEY_STYLES } from './key-registry.styles';

/** Inventory "Keys" tab: door-key registry as cards or an editable table, plus issue/return. */
@Component({
  selector: 'app-key-registry',
  standalone: true,
  imports: [DatePipe, FormsModule, NgIcon, SkeletonComponent, KeyEditSheetComponent, KeyIssueSheetComponent],
  providers: [provideIcons({ lucidePencil })],
  template: `
    <div class="kt-toolbar">
      <div class="seg" role="group" aria-label="Key view">
        <button type="button" [class.on]="keyView() === 'cards'" [attr.aria-pressed]="keyView() === 'cards'" (click)="keyView.set('cards')">Cards</button>
        <button type="button" [class.on]="keyView() === 'table'" [attr.aria-pressed]="keyView() === 'table'" (click)="keyView.set('table')">Table</button>
      </div>
      @if (auth.can('inventory', 'manage') && keyView() === 'table') {
        @if (!keyEditMode()) {
          <button class="btn btn-sm" (click)="keyEditMode.set(true)"><ng-icon name="lucidePencil" size="14" aria-hidden="true" /> Edit in table</button>
        } @else {
          <span class="kt-edit-hint">Change a row, then save it</span>
          <button class="btn btn-sm" (click)="exitKeyEdit()">Done</button>
        }
      }
    </div>

    @if (keys() === null) {
      <app-skeleton class="row" [count]="3" [height]="180" />
    } @else if (keyView() === 'cards') {
      <div class="key-grid">
        @for (k of sortedKeys(); track k.id; let i = $index) {
          <div class="card keycard enter" [style.--i]="i < 12 ? i : 12">
            <div class="key-body">
              <div class="key-head">
                @if (k.registry_no) {
                  <span class="key-roundel mono">{{ k.registry_no }}</span>
                }
                <span class="key-site">{{ k.site || k.warehouse?.name || 'Site-wide' }}</span>
                <span class="key-pill" [attr.data-out]="k.open_issues.length >= k.copies">{{ availability(k) }}</span>
              </div>
              <h3 class="key-label">{{ k.label }}</h3>
              @if (k.open_issues.length) {
                <div class="key-holders">
                  @for (i of k.open_issues; track i.id) {
                    <div class="key-holder">
                      <span class="kh-name">{{ i.holder }}</span>
                      <span class="kh-due mono" [class.over]="isKeyOverdue(i)">{{ i.due_back ? ('due ' + (i.due_back | date: 'd MMM')) : '' }}</span>
                      @if (auth.can('inventory', 'manage')) {
                        <button class="btn btn-sm btn-ghost" (click)="returnKey(i.id)">Return</button>
                      }
                    </div>
                  }
                </div>
              }
            </div>
            @if (auth.can('inventory', 'manage')) {
              <div class="key-bar">
                <button class="btn btn-sm" (click)="startIssueKey(k)" [disabled]="k.open_issues.length >= k.copies">Issue</button>
                <button class="btn btn-sm" (click)="editKey(k)">Edit</button>
              </div>
            }
          </div>
        } @empty {
          <p class="empty">No keys yet. Add the keys to your warehouse doors to see who holds them.</p>
        }
      </div>
    } @else {
      <div class="card table-wrap">
        <table class="key-table" [class.editing]="keyEditMode()">
          <thead>
            <tr>
              <th class="num">No.</th><th>Label</th><th>Building</th><th>Code</th><th class="num">Copies</th><th>Status</th><th>Held by</th>
              @if (keyEditMode()) {
                <th><span class="sr-only">Save</span></th>
              }
            </tr>
          </thead>
          <tbody>
            @for (k of sortedKeys(); track k.id) {
              <tr [class.dirty]="keyEditMode() && keyDirty()[k.id]">
                @if (keyEditMode()) {
                  <td><input class="input kt-no" type="number" min="1" max="9999" aria-label="Registry number" [ngModel]="k.registry_no" (ngModelChange)="patchKeyRow(k, 'registry_no', $event)" /></td>
                  <td><input class="input kt-label" aria-label="Label" [ngModel]="k.label" (ngModelChange)="patchKeyRow(k, 'label', $event)" /></td>
                  <td>
                    <select class="input kt-site" aria-label="Building" [ngModel]="k.site" (ngModelChange)="patchKeyRow(k, 'site', $event)">
                      <option value="">None</option>
                      @for (s of ref.siteNames(k.site); track s) {
                        <option [value]="s">{{ s }}</option>
                      }
                    </select>
                  </td>
                  <td><input class="input kt-code mono" aria-label="Key code" [ngModel]="k.code" (ngModelChange)="patchKeyRow(k, 'code', $event)" /></td>
                  <td class="num"><input class="input kt-copies" type="number" min="1" max="99" aria-label="Copies" [ngModel]="k.copies" (ngModelChange)="patchKeyRow(k, 'copies', $event)" /></td>
                } @else {
                  <td class="num">
                    @if (k.registry_no) {
                      <span class="key-roundel mono">{{ k.registry_no }}</span>
                    } @else {
                      <span class="kt-dim">-</span>
                    }
                  </td>
                  <td class="kt-label-cell">{{ k.label }}</td>
                  <td>
                    @if (k.site) {
                      <span class="kt-building mono">{{ k.site }}</span>
                    } @else {
                      <span class="kt-dim">-</span>
                    }
                  </td>
                  <td><span class="mono kt-code-ro">{{ k.code || '-' }}</span></td>
                  <td class="num">{{ k.copies }}</td>
                }
                <td><span class="key-pill" [attr.data-out]="k.open_issues.length >= k.copies">{{ availability(k) }}</span></td>
                <td class="kt-holders">{{ k.open_issues.length ? holderNames(k) : '-' }}</td>
                @if (keyEditMode()) {
                  <td class="kt-save-cell">
                    @if (keyDirty()[k.id]) {
                      <button class="btn btn-sm btn-primary" (click)="saveKeyRow(k)">Save</button>
                    }
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
    }

    @if (editing(); as ed) {
      <app-key-edit-sheet [key]="ed.key" [warehouses]="warehouses()" (closed)="editing.set(null)" (saved)="afterChange()" (failed)="failed.emit($event)" />
    }
    @if (issueKeyTarget(); as target) {
      <app-key-issue-sheet [key]="target" (closed)="issueKeyTarget.set(null)" (issued)="afterChange()" (failed)="failed.emit($event)" />
    }
  `,
  styles: [SEG_STYLES, KEY_STYLES],
})
export class KeyRegistryComponent implements OnInit {
  private api = inject(ApiService);
  auth = inject(AuthService);
  readonly ref = inject(ReferenceService);

  readonly openCount = output<number>();
  readonly failed = output<string>();

  keys = signal<WarehouseKey[] | null>(null);
  warehouses = signal<Warehouse[]>([]);
  private readonly destroyRef = inject(DestroyRef);
  keyView = signal<'cards' | 'table'>('cards');
  keyEditMode = signal(false);
  keyDirty = signal<Record<number, Partial<WarehouseKey>>>({});
  /** open editor: key null means "new key" */
  editing = signal<{ key: WarehouseKey | null } | null>(null);
  issueKeyTarget = signal<WarehouseKey | null>(null);

  sortedKeys = computed(() => {
    const sites = this.ref.siteNames();
    const order = (s: string) => {
      const i = sites.indexOf(s);
      return i === -1 ? sites.length : i;
    };
    return [...(this.keys() ?? [])].sort(
      (a, b) =>
        order(a.site) - order(b.site) ||
        (a.registry_no ?? 9999) - (b.registry_no ?? 9999) ||
        a.label.localeCompare(b.label),
    );
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.api.get<Warehouse[]>('/inventory/warehouses').subscribe((w) => this.warehouses.set(w));
    this.loadKeys();
  }

  loadKeys(): void {
    // an answer that comes after the tab was left has nobody to tell
    this.api.get<WarehouseKey[]>('/keys').pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (k) => {
        this.keys.set(k);
        this.openCount.emit(k.reduce((n, key) => n + key.open_issues.length, 0));
      },
      error: (e) => {
        this.keys.set([]);
        this.failed.emit(apiError(e, 'Could not load the keys'));
      },
    });
  }

  editKey(key: WarehouseKey | null): void {
    this.editing.set({ key });
  }

  startIssueKey(k: WarehouseKey): void {
    this.issueKeyTarget.set(k);
  }

  afterChange(): void {
    this.editing.set(null);
    this.issueKeyTarget.set(null);
    this.loadKeys();
  }

  holderNames(k: WarehouseKey): string {
    return k.open_issues.map((i) => i.holder).join(', ');
  }

  availability(k: WarehouseKey): string {
    if (k.copies === 1) {
      return k.open_issues.length ? 'Issued out' : 'Available';
    }
    return `${k.copies - k.open_issues.length}/${k.copies}`;
  }

  isKeyOverdue(i: { due_back: string | null }): boolean {
    return !!i.due_back && new Date(i.due_back) < new Date();
  }

  exitKeyEdit(): void {
    this.keyEditMode.set(false);
    this.keyDirty.set({});
    this.loadKeys();
  }

  patchKeyRow(k: WarehouseKey, field: keyof WarehouseKey, value: unknown): void {
    this.keyDirty.update((d) => ({ ...d, [k.id]: { ...d[k.id], [field]: value } }));
  }

  async saveKeyRow(k: WarehouseKey): Promise<void> {
    const changes = this.keyDirty()[k.id];
    if (!changes) {
      return;
    }
    const merged = { ...k, ...changes };
    try {
      await firstValueFrom(
        this.api.put(`/keys/${k.id}`, {
          registry_no: merged.registry_no ? Number(merged.registry_no) : null,
          site: merged.site,
          warehouse_id: merged.warehouse?.id ?? null,
          label: merged.label,
          code: merged.code,
          copies: Math.max(1, Number(merged.copies) || 1),
          notes: merged.notes,
        }),
      );
      this.keyDirty.update((d) => {
        const { [k.id]: _done, ...rest } = d;
        return rest;
      });
      this.loadKeys();
    } catch (e) {
      this.failed.emit(apiError(e, 'Could not save the key'));
    }
  }

  async returnKey(issueId: number): Promise<void> {
    try {
      await firstValueFrom(this.api.post(`/keys/issues/${issueId}/return`));
      this.loadKeys();
    } catch (e) {
      this.failed.emit(apiError(e, 'Could not return the key'));
    }
  }
}
