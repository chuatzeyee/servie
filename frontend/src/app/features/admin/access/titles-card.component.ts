import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList } from '@angular/cdk/drag-drop';
import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, inject, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideGripVertical, lucideIdCard, lucidePlus } from '@ng-icons/lucide';
import { JobTitle } from '../../../core/models';
import { ADMIN_STYLES } from '../admin-ui';
import { countOf } from './access-model';
import { AskDialogComponent } from './ask-dialog.component';
import { InlineNameComponent } from './inline-name.component';
import { MenuItem, MoreMenuComponent } from './more-menu.component';
import { REORDER_STYLES, placeAsked } from './reorder.styles';
import { TeamsStore } from './teams.store';

/** The job titles in their order, with how many people hold each. */
@Component({
  selector: 'app-titles-card',
  standalone: true,
  imports: [CdkDrag, CdkDragHandle, CdkDropList, NgIcon, AskDialogComponent, InlineNameComponent, MoreMenuComponent],
  providers: [provideIcons({ lucideGripVertical, lucideIdCard, lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel" aria-labelledby="titles-title">
      <header class="panel-head">
        <div>
          <h2 id="titles-title">Job titles</h2>
          <p class="sub">Shown beside people's names, and offered in this order.</p>
        </div>
        <div class="panel-acts"><button type="button" class="btn add-title" (click)="add()"><ng-icon name="lucidePlus" size="16" aria-hidden="true" />Add title</button></div>
      </header>
      @if (store.titles().length) {
        <ol class="rows" cdkDropList cdkDropListLockAxis="y" (cdkDropListDropped)="drop($event)">
          @for (t of store.titles(); track t.id; let i = $index) {
            <li class="row title" cdkDrag>
              <button type="button" class="grip" cdkDragHandle [id]="'grip-title-' + t.id" [attr.aria-label]="'Move ' + t.name + ' with the up and down arrow keys'" (keydown)="key($event, t, i)">
                <ng-icon name="lucideGripVertical" size="16" aria-hidden="true" />
              </button>
              <app-inline-name class="row-main" [small]="true" [name]="t.name" label="Job title" (renamed)="store.renameTitle(t, $event)" />
              <span class="held">{{ held(t) }}</span>
              <app-more-menu [label]="'More for ' + t.name" [items]="acts(i)" (picked)="act($event, t, i)" />
            </li>
          }
        </ol>
      } @else {
        <div class="empty">
          <ng-icon name="lucideIdCard" size="26" aria-hidden="true" />
          <strong>No job titles yet</strong>
          <p>Add the titles your team uses, then give each person theirs under People.</p>
        </div>
      }
    </section>
    <app-ask-dialog #dialog />
  `,
  styles: [ADMIN_STYLES, REORDER_STYLES, `
    .panel-head { flex-wrap: nowrap; }
    .panel-acts { flex: none; }
    .title { gap: var(--s2); min-height: 56px; padding-left: var(--s3); }
    .held { flex: none; color: var(--ink-3); font-size: 14px; font-variant-numeric: tabular-nums; }
    @media (max-width: 720px) { .title { padding: var(--s1) var(--s2); } }
  `],
})
export class TitlesCardComponent {
  protected readonly store = inject(TeamsStore);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialog = viewChild.required<AskDialogComponent>('dialog');

  protected held(title: JobTitle): string {
    const n = this.store.holders().get(title.id) ?? 0;
    return n ? countOf(n, 'person', 'people') : 'Nobody';
  }
  protected acts(index: number): MenuItem[] {
    return [
      { key: 'up', label: 'Move up', disabled: index === 0 },
      { key: 'down', label: 'Move down', disabled: index === this.store.titles().length - 1 },
      { key: 'delete', label: 'Delete title', danger: true },
    ];
  }

  protected act(key: string, title: JobTitle, index: number): void {
    if (key !== 'delete') return void this.move(title, index, index + (key === 'up' ? -1 : 1));
    this.dialog().ask({ title: `Delete ${title.name}?`, body: "You can only delete a title that nobody holds. This can't be undone.", action: 'Delete', danger: true, failed: `Could not delete ${title.name}.` }, () => this.store.deleteTitle(title));
  }
  protected add(): void {
    this.dialog().ask({ title: 'New job title', field: { label: 'Name' }, action: 'Add title', failed: 'Could not add the title.' }, this.store.addTitle);
  }

  protected drop(event: CdkDragDrop<unknown>): void {
    if (event.previousIndex !== event.currentIndex) void this.store.moveTitle(event.previousIndex, event.currentIndex);
  }
  protected key(event: KeyboardEvent, title: JobTitle, index: number): void {
    const to = placeAsked(event, index, this.store.titles().length);
    if (to !== null) void this.move(title, index, to);
  }
  private async move(title: JobTitle, from: number, to: number): Promise<void> {
    const saved = this.store.moveTitle(from, to);
    this.focusGrip(title); // the row that moves loses the focus
    await saved;
    this.focusGrip(title); // and moves back when the order was refused
  }
  private focusGrip(title: JobTitle): void {
    afterNextRender(() => {
      const focused = document.activeElement;
      if (!focused || focused === document.body) this.host.nativeElement.querySelector<HTMLElement>(`#grip-title-${title.id}`)?.focus();
    }, { injector: this.injector });
  }
}
