import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '@app/core/api.service';
import { Refusal, refusalOf } from './refusal';

export interface Organisation {
  readonly address: string;
  readonly name: string;
  /** False for one that added this account's address and waits for its first visit. */
  readonly joined: boolean;
}

/** `GET /api/organisations`: the Google account, in no organisation in particular. */
export interface Account {
  /** Null where Google has not verified it. */
  readonly email: string | null;
  readonly name: string;
  readonly organisations: readonly Organisation[];
  readonly may_register: boolean;
  readonly why_not: string | null;
}

@Injectable({ providedIn: 'root' })
export class AccountStore {
  private readonly api = inject(ApiService);
  private readonly held = signal<Account | null>(null);
  private readonly failed = signal<Refusal | null>(null);
  readonly account = this.held.asReadonly();
  /** Why it could not be read. */
  readonly refusal = this.failed.asReadonly();

  async load(): Promise<void> {
    try {
      this.held.set(await firstValueFrom(this.api.get<Account>('/organisations')));
      this.failed.set(null);
    } catch (error) {
      this.failed.set((error instanceof HttpErrorResponse && refusalOf(error)) || { kind: 'unreachable' });
    }
  }
}
