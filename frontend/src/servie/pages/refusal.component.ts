import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { OPERATOR } from '../legal/operator';
import { Refusal } from '../session/refusal';
import { OUTER_STYLES } from './outer.styles';

interface Words {
  readonly title: string;
  readonly text: string;
  readonly again: boolean;
}

/** Why nobody gets further, in words that say what to do about it. 'signed-out' is the caller's own page. */
@Component({
  selector: 'servie-refusal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card stack" role="status">
      <h1>{{ words().title }}</h1>
      <p>{{ words().text }}</p>
      @if (refusal().kind === 'not-added') {
        <p>
          @if (email(); as mine) {You're signed in as <span class="strong">{{ mine }}</span>. }Ask an administrator there to add
          this email address in Admin, under People. Then try again.
        </p>
      }
      @if (refusal().kind === 'suspended') {<p>If you have questions, email <a [href]="'mailto:' + operator.email">{{ operator.email }}</a>.</p>}
      <div class="acts">
        @if (words().again) {<button type="button" class="btn btn-lg btn-primary" [disabled]="busy()" (click)="again.emit()">{{ busy() ? 'Trying' : 'Try again' }}</button>}
        @if (refusal().kind === 'not-added') {<button type="button" class="btn btn-lg" (click)="otherAccount.emit()">Use another account</button>}
        @if (inside() && refusal().kind !== 'unreachable' && refusal().kind !== 'paused') {<a class="btn btn-lg" href="#/organisations">Your organisations</a>}
      </div>
    </section>
  `,
  styles: OUTER_STYLES,
})
export class RefusalComponent {
  readonly refusal = input.required<Refusal>();
  readonly email = input<string | null>(null);
  readonly busy = input(false);
  /** In an organisation's place, where another one may be the way out. */
  readonly inside = input(true);
  readonly again = output<void>();
  readonly otherAccount = output<void>();
  protected readonly operator = OPERATOR;

  protected readonly words = computed<Words>(() => {
    const refusal = this.refusal();
    switch (refusal.kind) {
      case 'not-added':
        return { title: 'You have not been added here', text: 'Your account isn\'t in the organisation at this address, or there is no organisation here.', again: true };
      case 'inactive':
        return { title: 'Your access here is switched off', text: 'An administrator in your organisation switched it off, and can switch it on again.', again: true };
      case 'suspended':
        return { title: 'This organisation is suspended', text: 'You and your teammates can\'t open it for now.', again: false };
      case 'paused':
        return {
          title: `Paused until ${refusal.until}`,
          text: 'Servie has reached its usage limit, or is down for maintenance. You can\'t open or change anything until then. What you saved is kept.',
          again: true,
        };
      default:
        return { title: 'Servie isn\'t answering', text: 'Check your connection. If that\'s fine, the problem is with Servie, so try again in a few minutes.', again: true };
    }
  });
}
