import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from '../../../core/auth.service';
import { AccessGrant, AccessProfileSummary, ModuleKey } from '../../../core/models';
import { Grants, sameGrant } from './access-model';

interface Held {
  readonly owner: number | undefined;
  readonly profiles: Readonly<Record<number, Grants>>;
}

/** Changes to profiles that are not saved yet. They outlive the tab, so that a look at another one loses nothing;
 *  they belong to the administrator who made them. */
@Injectable({ providedIn: 'root' })
export class ProfileDrafts {
  private readonly auth = inject(AuthService);
  private readonly held = signal<Held>({ owner: undefined, profiles: {} });

  /** What differs from the saved profile. */
  of(profile: AccessProfileSummary): Grants {
    const drafts = this.mine()[profile.id] ?? {};
    return Object.fromEntries(Object.entries(drafts).filter(([key, grant]) => !sameGrant(grant, profile.grants[key as ModuleKey])));
  }

  set(profile: AccessProfileSummary, module: ModuleKey, grant: AccessGrant): void {
    this.put(profile.id, { ...this.mine()[profile.id], [module]: grant });
  }

  drop(profileId: number): void {
    this.put(profileId, {});
  }

  private put(profileId: number, grants: Grants): void {
    this.held.set({ owner: this.auth.user()?.id, profiles: { ...this.mine(), [profileId]: grants } });
  }

  private mine(): Readonly<Record<number, Grants>> {
    const held = this.held();
    return held.owner === this.auth.user()?.id ? held.profiles : {};
  }
}
