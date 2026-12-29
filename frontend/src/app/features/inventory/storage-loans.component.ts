import { Component, computed, inject, input, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { OrgProfileService, midSentence } from '../../core/org-profile.service';
import { Asset, StorageLoan } from '../../core/models';
import { apiError } from './key-model';

const LOAN_STYLES = `
  :host { display: block; }
  .table-wrap { position: relative; overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table { width: 100%; border-collapse: collapse; font-size: 15px; }
  th {
    text-align: left; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em;
    color: var(--ink-3); padding: 12px 14px; border-bottom: 1px solid var(--line); white-space: nowrap;
  }
  td { padding: 8px 14px; border-bottom: 1px solid var(--line-soft); vertical-align: middle; }
  tr:last-child td { border-bottom: none; }
  .empty { color: var(--ink-3); text-align: center; padding: var(--s5) !important; }
  .ok-txt, .open-txt { font-weight: 600; font-size: 13px; color: var(--ok); }
  .open-txt { color: var(--warn); }
  .overdue-loan { color: var(--danger); font-weight: 600; }
  .loan-new { margin-top: var(--s4); padding: var(--s4); }
  .loan-new h3 { font-size: 15px; font-weight: 600; margin-bottom: var(--s3); }
  .loan-form { display: grid; grid-template-columns: 2fr 2fr 1fr auto; gap: var(--s2); }
  @media (max-width: 1000px) { .loan-form { grid-template-columns: 1fr 1fr; } }
  @media (max-width: 600px) {
    .loan-form { grid-template-columns: 1fr; }
    thead { display: none; }
    table, tbody { display: block; }
    tr {
      display: grid; gap: 4px var(--s2); align-items: center; padding: var(--s3) var(--s4); border-bottom: 1px solid var(--line-soft);
      grid-template-columns: auto 1fr auto; grid-template-areas: 'item . st' 'bor bor bor' 'iss due act';
    }
    tr:last-child { border-bottom: 0; }
    td { display: block; padding: 0; border: 0; min-width: 0; }
    .l-item { grid-area: item; font-weight: 600; color: var(--duty); }
    .l-st { grid-area: st; } .l-bor { grid-area: bor; } .l-by { display: none; }
    .l-iss { grid-area: iss; } .l-due { grid-area: due; } .l-act { grid-area: act; }
    .l-iss, .l-due { font-size: 13px; color: var(--ink-3); }
    .l-iss::before { content: 'Issued '; } .l-due::before { content: 'Due '; }
  }
`;

/** Inventory tab named by `storage_label`: the register of storage device loans and the issue form. */
@Component({
  selector: 'app-storage-loans',
  standalone: true,
  imports: [DatePipe, FormsModule],
  template: `
    <div class="card table-wrap enter-fade">
      <table class="loans stack">
        <thead>
          <tr><th>{{ org.words().storage_item }}</th><th>Borrower</th><th>Issued by</th><th>Issued</th><th>Due back</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr>
        </thead>
        <tbody>
          @for (l of loans(); track l.id) {
            <tr>
              <td class="l-item mono">{{ l.asset.inventory_number }}</td>
              <td class="l-bor">{{ l.borrower }}</td>
              <td class="l-by">{{ l.issued_by.full_name }}</td>
              <td class="l-iss">{{ l.issued_at | date: 'd MMM' }}</td>
              <td class="l-due" [class.overdue-loan]="isOverdue(l)">{{ l.due_back ? (l.due_back | date: 'd MMM') : '-' }}</td>
              <td class="l-st">
                @if (l.returned_at) {
                  <span class="ok-txt">Returned</span>
                } @else {
                  <span class="open-txt">On loan</span>
                }
              </td>
              <td class="l-act">
                @if (!l.returned_at && auth.can('inventory', 'manage')) {
                  <button class="btn btn-sm" (click)="returnLoan(l)">Return</button>
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="7" class="empty">No loans recorded. {{ org.words().loan_rule }}</td></tr>
          }
        </tbody>
      </table>
    </div>
    @if (auth.can('inventory', 'manage')) {
      <div class="card loan-new">
        <h3>Issue a {{ item() }}</h3>
        <div class="loan-form">
          <select class="input" [attr.aria-label]="org.words().storage_item" [(ngModel)]="loanAssetId">
            <option value="">Select a {{ item() }}</option>
            @for (a of storageAssets(); track a.id) {
              <option [value]="a.id">{{ a.inventory_number }} ({{ a.model }})</option>
            }
          </select>
          <input class="input" aria-label="Borrower" [(ngModel)]="loanBorrower" placeholder="Borrower (name, dept)" />
          <input class="input" aria-label="Due back" type="date" [(ngModel)]="loanDue" />
          <button class="btn btn-primary" (click)="issueLoan()" [disabled]="!loanAssetId || !loanBorrower">Issue</button>
        </div>
      </div>
    }
  `,
  styles: [LOAN_STYLES],
})
export class StorageLoansComponent {
  private api = inject(ApiService);
  auth = inject(AuthService);
  protected readonly org = inject(OrgProfileService);
  protected readonly item = computed(() => midSentence(this.org.words().storage_item));

  readonly loans = input<StorageLoan[]>([]);
  readonly storageAssets = input<Asset[]>([]);
  readonly changed = output<void>();
  readonly failed = output<string>();

  loanAssetId: number | '' = '';
  loanBorrower = '';
  loanDue = '';

  isOverdue(l: StorageLoan): boolean {
    return !l.returned_at && !!l.due_back && new Date(l.due_back) < new Date();
  }

  async issueLoan(): Promise<void> {
    try {
      await firstValueFrom(
        this.api.post('/inventory/loans', { asset_id: Number(this.loanAssetId), borrower: this.loanBorrower, due_back: this.loanDue || null }),
      );
      this.loanAssetId = '';
      this.loanBorrower = '';
      this.loanDue = '';
      this.changed.emit();
    } catch (e) {
      this.failed.emit(apiError(e, 'Could not issue the loan'));
    }
  }

  async returnLoan(l: StorageLoan): Promise<void> {
    try {
      await firstValueFrom(this.api.post(`/inventory/loans/${l.id}/return`));
      this.changed.emit();
    } catch (e) {
      this.failed.emit(apiError(e, 'Could not return the loan'));
    }
  }
}
