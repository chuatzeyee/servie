import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/**
 * Loading placeholder (stacked global .skeleton bones) shaped like the content it stands in for, so a slow
 * connection never shows confident-but-false empty states. Decorative only:
 * the host is hidden from assistive tech.
 */
@Component({
  selector: 'app-skeleton',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', class: 'skel-group' },
  template: `
    @for (i of items(); track i) {
      <div class="skeleton" [style.height.px]="height()"></div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s2); }
    :host(.row) { flex-direction: row; }
    :host(.row) .skeleton { flex: 1; }
    /* the shimmer itself is the global .skeleton primitive (styles.scss) */
    .skeleton { border-radius: var(--r2); }
  `,
})
export class SkeletonComponent {
  readonly count = input(3);
  readonly height = input(56);
  protected readonly items = computed(() => Array.from({ length: this.count() }, (_, i) => i));
}
