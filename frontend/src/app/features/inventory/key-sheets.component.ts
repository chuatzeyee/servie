import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideMinus, lucidePlus, lucideX } from '@ng-icons/lucide';
import { ApiService } from '../../core/api.service';
import { OrgProfileService } from '../../core/org-profile.service';
import { Warehouse } from '../../core/models';
import { SHEET_STYLES } from '../shared/sheet';
import { SheetDragDirective } from '../../core/sheet-drag.directive';
import { SHEET_LEAVE } from '../shared/sheet-leave';
import { KeyDraft, WarehouseKey, apiError, draftFromKey } from './key-model';
import { ListFieldComponent } from './list-field.component';

const FORM_STYLES = `
  .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s3); }
  .span2 { grid-column: span 2; }
  .sheet-foot { display: flex; justify-content: flex-end; gap: var(--s2); padding-top: var(--s2); }
  .key-del { margin-right: auto; }
  .stepper { display: flex; align-items: center; gap: var(--s2); }
  .step-val { min-width: 32px; text-align: center; font-size: 16px; font-weight: 600; }
  @media (max-width: 600px) {
    .form-grid { grid-template-columns: 1fr 1fr; }
    .sheet-foot .btn { flex: 1; }
  }
`;

/** Create or edit a door key (null key = new). */
@Component({
  selector: 'app-key-edit-sheet',
  standalone: true,
  animations: [SHEET_LEAVE],
  host: { '[@sheet]': '' },
  imports: [FormsModule, ListFieldComponent, NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucideMinus, lucidePlus, lucideX })],
  template: `
    <div class="scrim" (click)="closed.emit()"></div>
    <div class="sheet" role="dialog" aria-modal="true" [attr.aria-label]="key() ? 'Edit key' : 'New key'" appSheetDrag (dismiss)="closed.emit()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <div class="sheet-head">
        <h2>{{ key() ? 'Edit key' : 'New key' }}</h2>
        <button class="sheet-x" (click)="closed.emit()" aria-label="Close"><ng-icon name="lucideX" size="18" aria-hidden="true" /></button>
      </div>
      <div class="form-grid">
        <div class="span2">
          <label class="field" for="k-label">Label</label>
          <input id="k-label" class="input" [(ngModel)]="draft.label" [placeholder]="'e.g. ' + org.words().example_key" />
        </div>
        <div>
          <label class="field" for="k-no">Registry no.</label>
          <input id="k-no" class="input" type="number" min="1" max="9999" inputmode="numeric" [(ngModel)]="draft.registry_no" placeholder="e.g. 12" />
        </div>
        <app-list-field list="sites" fieldId="k-site" blank="No site" [value]="draft.site" (picked)="draft.site = $event" />
        <div class="span2">
          <label class="field" for="k-wh">Warehouse</label>
          <select id="k-wh" class="input" [(ngModel)]="draft.warehouse_id">
            <option [ngValue]="null">No warehouse</option>
            @for (w of warehouses(); track w.id) {
              <option [ngValue]="w.id">{{ w.name }}</option>
            }
          </select>
        </div>
        <div>
          <label class="field" for="k-code">Key code</label>
          <input id="k-code" class="input" [(ngModel)]="draft.code" [placeholder]="'e.g. ' + org.words().example_key_code" />
        </div>
        <div>
          <span class="field">Copies</span>
          <div class="stepper">
            <button class="icon-btn" type="button" (click)="stepCopies(-1)" [disabled]="draft.copies <= 1" aria-label="Fewer copies"><ng-icon name="lucideMinus" size="16" aria-hidden="true" /></button>
            <span class="step-val mono" aria-live="polite">{{ draft.copies }}</span>
            <button class="icon-btn" type="button" (click)="stepCopies(1)" [disabled]="draft.copies >= 99" aria-label="More copies"><ng-icon name="lucidePlus" size="16" aria-hidden="true" /></button>
          </div>
        </div>
        <div class="span2">
          <label class="field" for="k-notes">Notes</label>
          <input id="k-notes" class="input" [(ngModel)]="draft.notes" [placeholder]="org.words().example_key_notes" />
        </div>
      </div>
      <div class="sheet-foot">
        @if (key()) {
          <button class="btn btn-danger key-del" (click)="remove()">Delete</button>
        }
        <button class="btn" (click)="closed.emit()">Cancel</button>
        <button class="btn btn-primary" (click)="save()" [disabled]="!draft.label || busy()">Save</button>
      </div>
    </div>
  `,
  styles: [SHEET_STYLES, FORM_STYLES],
})
export class KeyEditSheetComponent implements OnInit {
  protected readonly org = inject(OrgProfileService);
  private api = inject(ApiService);

  readonly key = input<WarehouseKey | null>(null);
  readonly warehouses = input<Warehouse[]>([]);
  readonly closed = output<void>();
  readonly saved = output<void>();
  readonly failed = output<string>();

  draft: KeyDraft = draftFromKey(null);
  busy = signal(false);

  ngOnInit(): void {
    this.draft = draftFromKey(this.key());
  }

  stepCopies(delta: number): void {
    this.draft = { ...this.draft, copies: Math.min(99, Math.max(1, (Number(this.draft.copies) || 1) + delta)) };
  }

  async save(): Promise<void> {
    const id = this.key()?.id;
    const body = {
      ...this.draft,
      warehouse_id: this.draft.warehouse_id === null ? null : Number(this.draft.warehouse_id),
      registry_no: this.draft.registry_no ? Number(this.draft.registry_no) : null,
    };
    this.busy.set(true);
    try {
      await firstValueFrom(id ? this.api.put(`/keys/${id}`, body) : this.api.post('/keys', body));
      this.saved.emit();
    } catch (e) {
      this.failed.emit(apiError(e, 'Could not save the key'));
    } finally {
      this.busy.set(false);
    }
  }

  async remove(): Promise<void> {
    const id = this.key()?.id;
    if (!id || !confirm('Delete this key and its record of who held it? This cannot be undone.')) {
      return;
    }
    try {
      await firstValueFrom(this.api.delete(`/keys/${id}`));
      this.saved.emit();
    } catch (e) {
      this.failed.emit(apiError(e, 'Could not delete the key'));
    }
  }
}

/** Issue a key to a team member or someone outside the team. */
@Component({
  selector: 'app-key-issue-sheet',
  standalone: true,
  animations: [SHEET_LEAVE],
  host: { '[@sheet]': '' },
  imports: [FormsModule, NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucideX })],
  template: `
    <div class="scrim" (click)="closed.emit()"></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Issue key" appSheetDrag (dismiss)="closed.emit()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <div class="sheet-head">
        <h2>Issue {{ key().label }}</h2>
        <button class="sheet-x" (click)="closed.emit()" aria-label="Close"><ng-icon name="lucideX" size="18" aria-hidden="true" /></button>
      </div>
      <div>
        <label class="field" for="i-to">Issue to</label>
        <select id="i-to" class="input" [(ngModel)]="pick">
          @for (u of team(); track u.id) {
            <option [value]="u.full_name">{{ u.full_name }}</option>
          }
          <option value="__others__">Someone else</option>
        </select>
      </div>
      @if (pick === '__others__') {
        <div>
          <label class="field" for="i-name">Name and department</label>
          <input id="i-name" class="input" [(ngModel)]="holder" [placeholder]="'e.g. ' + org.words().example_key_holder" />
        </div>
      }
      <div>
        <label class="field" for="i-due">Due back</label>
        <input id="i-due" class="input" type="date" [(ngModel)]="due" />
      </div>
      <div class="sheet-foot">
        <button class="btn" (click)="closed.emit()">Cancel</button>
        <button class="btn btn-primary" (click)="issue()" [disabled]="!effectiveHolder() || busy()">Issue key</button>
      </div>
    </div>
  `,
  styles: [SHEET_STYLES, FORM_STYLES],
})
export class KeyIssueSheetComponent implements OnInit {
  protected readonly org = inject(OrgProfileService);
  private api = inject(ApiService);

  readonly key = input.required<WarehouseKey>();
  readonly closed = output<void>();
  readonly issued = output<void>();
  readonly failed = output<string>();

  team = signal<{ id: number; full_name: string }[]>([]);
  pick = '__others__';
  holder = '';
  due = '';
  busy = signal(false);

  ngOnInit(): void {
    firstValueFrom(this.api.get<{ id: number; full_name: string }[]>('/users'))
      .then((users) => {
        this.team.set(users);
        if (this.pick === '__others__' && users.length) {
          this.pick = users[0].full_name;
        }
      })
      .catch((e) => this.failed.emit(apiError(e, 'Could not load the team list')));
  }

  effectiveHolder(): string {
    return (this.pick === '__others__' ? this.holder : this.pick).trim();
  }

  async issue(): Promise<void> {
    const holder = this.effectiveHolder();
    if (!holder) {
      return;
    }
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post(`/keys/${this.key().id}/issue`, { holder, due_back: this.due || null }));
      this.issued.emit();
    } catch (e) {
      this.failed.emit(apiError(e, 'Could not issue the key'));
    } finally {
      this.busy.set(false);
    }
  }
}
