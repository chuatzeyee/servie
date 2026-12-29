import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck } from '@ng-icons/lucide';
import { ListName, ReferenceService } from '../../core/reference.service';
import { SkeletonComponent } from '../shared/skeleton.component';
import { countOf } from './access/access-model';
import { CHOICE_STYLES } from './access/choice.styles';
import { ADMIN_STYLES } from './admin-ui';
import { LISTS, ListCardComponent } from './list-card.component';

const NAMES: readonly ListName[] = ['networks', 'sites', 'categories'];

/** Admin, Lists: one of the lists is chosen from the cards and edited below. */
@Component({
  selector: 'app-lists-tab',
  standalone: true,
  imports: [NgIcon, ListCardComponent, SkeletonComponent],
  providers: [provideIcons({ lucideCheck })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ref.failed()) {
      <p class="admin-error" role="alert">Could not load the lists. <button type="button" class="btn btn-sm" (click)="ref.load()">Try again</button></p>
    } @else if (!ref.loaded()) {
      <app-skeleton [count]="2" [height]="84" />
    }
    @if (ref.loaded()) {
      <div class="choices" role="group" aria-label="Lists">
        @for (l of names; track l) {
          <button type="button" class="choice" [class.on]="l === chosen()" [attr.aria-pressed]="l === chosen()" (click)="chosen.set(l)">
            <strong>{{ lists[l].title }}</strong>
            <span>{{ size(l) }}</span>
            @if (l === chosen()) {<ng-icon name="lucideCheck" size="18" aria-hidden="true" />}
          </button>
        }
      </div>
      <!-- a list has its own card, so that nothing typed for one stays for the next -->
      @for (l of [chosen()]; track l) {<app-list-card [list]="l" />}
    }
  `,
  styles: [ADMIN_STYLES, CHOICE_STYLES, `
    .admin-error { margin-inline: 0; }
    .choices { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    @media (max-width: 720px) { .choice { padding: var(--s2); } }
  `],
})
export class ListsTabComponent implements OnInit {
  protected readonly ref = inject(ReferenceService);
  protected readonly names = NAMES;
  protected readonly lists = LISTS;
  protected readonly chosen = signal<ListName>('networks');

  ngOnInit(): void {
    void this.ref.load();
  }

  protected size(list: ListName): string {
    const n = this.ref[list]().length;
    return n ? countOf(n, 'entry', 'entries') : 'Empty';
  }
}
