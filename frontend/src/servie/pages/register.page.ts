import { ChangeDetectionStrategy, Component, OnDestroy, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '@app/core/api.service';
import { timeZones } from '@app/core/time-zones';
import { parseErrorDetail } from '@app/features/admin/admin-error.util';
import { AGREEMENT_VERSION, OPERATOR, SOURCE_CODE, TERMS_VERSION } from '../legal/operator';
import { AccountStore } from '../session/account.store';
import { keeper } from '../session/keeper';
import { linkTo, pageHash } from '../session/place';
import { BrandComponent } from './brand.component';
import { FrameComponent } from './frame.component';
import { OUTER_STYLES } from './outer.styles';
import { RefusalComponent } from './refusal.component';
import { ADDRESS_MAX, AddressState, NAME_MAX, Registration, addressAtOnce, missing, registrationBody, suggestAddress } from './register-model';
import { REGISTER_STYLES } from './register.styles';

const WAIT_MS = 350;
interface Available { readonly available: boolean; readonly message: string | null }

/** Registering an organisation: its name, an address that is checked as it is typed, and the declaration. */
@Component({
  selector: 'servie-register',
  standalone: true,
  imports: [BrandComponent, FormsModule, FrameComponent, RefusalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './register.page.html',
  styles: [OUTER_STYLES, REGISTER_STYLES],
})
export class RegisterPage implements OnDestroy {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly session = keeper();
  protected readonly store = inject(AccountStore);

  protected readonly max = { name: NAME_MAX, address: ADDRESS_MAX };
  protected readonly operator = OPERATOR;
  protected readonly code = SOURCE_CODE;
  protected readonly hash = pageHash;
  /** What stands before the address: 'chuatzeyee.github.io/servie/#/o/'. */
  protected readonly before = linkTo({ address: null, path: '/o/' }).replace(/^https?:\/\//, '');
  protected readonly zones = timeZones('Asia/Singapore');

  protected readonly form = signal<Registration>({
    name: '', address: '', timezone: 'Asia/Singapore', officerName: '', officerEmail: '', officerPhone: '', inSingapore: false, accepts: false,
  });
  protected readonly address = signal<AddressState>({ kind: 'empty' });
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly made = signal<{ address: string; name: string } | null>(null);
  /** Until somebody types an address, it follows the name. */
  private chosen = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asked = 0;

  constructor() {
    void this.load();
    effect(() => {
      if (this.store.refusal()?.kind !== 'signed-out') return;
      this.session.forget();
      void this.router.navigate(['/'], { queryParams: { next: '/register' } });
    });
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }

  protected load(): Promise<void> {
    return this.store.load();
  }

  protected set(changes: Partial<Registration>): void {
    this.form.update((form) => ({ ...form, ...changes }));
    this.error.set('');
  }

  protected setName(name: string): void {
    this.set({ name });
    if (!this.chosen) this.check(suggestAddress(name));
  }

  protected setAddress(typed: string): void {
    this.chosen = typed !== '';
    this.check(typed.toLowerCase().trim());
  }

  private check(address: string): void {
    this.set({ address });
    clearTimeout(this.timer);
    const turn = ++this.asked;
    const atOnce = addressAtOnce(address);
    this.address.set(atOnce ?? { kind: 'checking' });
    if (!atOnce) this.timer = setTimeout(() => void this.ask(address, turn), WAIT_MS);
  }

  private async ask(address: string, turn: number): Promise<void> {
    let state: AddressState;
    try {
      const { available, message } = await firstValueFrom(this.api.get<Available>(`/organisations/addresses/${address}`));
      state = available ? { kind: 'free' } : { kind: 'refused', why: `${message ?? 'You can\'t use this address'}.` };
    } catch {
      state = { kind: 'unknown' }; // registering asks again
    }
    if (turn === this.asked) this.address.set(state);
  }

  protected async register(): Promise<void> {
    if (this.busy()) return;
    const wrong = missing(this.form(), this.address());
    if (wrong) return this.error.set(wrong);
    this.busy.set(true);
    this.error.set('');
    try {
      const body = registrationBody(this.form(), TERMS_VERSION, AGREEMENT_VERSION);
      this.made.set(await firstValueFrom(this.api.post<{ address: string; name: string }>('/organisations', body)));
      window.scrollTo(0, 0);
    } catch (error) {
      const why = parseErrorDetail(error);
      this.error.set(why ? `${why.replace(/\.$/, '')}.` : 'Servie didn\'t answer. Your organisation may be registered already, so check your organisations before you try again.');
      if (why && /address/.test(why)) this.check(this.form().address);
    } finally {
      this.busy.set(false);
    }
  }

  protected signOut(): void {
    void this.session.signOut();
    void this.router.navigateByUrl('/');
  }

  protected byInvitation = (): boolean => /^Only listed addresses/.test(this.store.account()?.why_not ?? '');
}
