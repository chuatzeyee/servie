import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../../core/api.service';
import { AuthService } from '../../../core/auth.service';
import { AccessProfileSummary, AppSettings, JobTitle, User } from '../../../core/models';
import { AccessService } from '../access.service';
import { parseErrorDetail } from '../admin-error.util';
import { OrgService } from '../org.service';
import { SettingsService } from '../settings.service';

const NOTICE_MS = 6000;

export interface Notice {
  readonly text: string;
  readonly bad: boolean;
}

export interface PersonChanges {
  readonly full_name?: string;
  readonly title?: string;
  readonly job_title_id?: number | null;
}

/** What became of a change to several people. */
export interface BulkResult {
  readonly what: string;
  readonly done: number;
  readonly failed: readonly { readonly id: number; readonly name: string; readonly why: string }[];
}

interface Shown {
  readonly profile_id?: number | null;
  readonly job_title_id?: number | null;
}

/** The people of the People tab and everything that can be done to them. One for each tab that is open. */
@Injectable()
export class PeopleStore implements OnDestroy {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly access = inject(AccessService);
  private readonly org = inject(OrgService);
  private readonly settingsSvc = inject(SettingsService);
  private readonly router = inject(Router);
  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly me = this.auth.user();
  readonly users = signal<User[]>([]);
  readonly titles = signal<JobTitle[]>([]);
  readonly profiles = signal<AccessProfileSummary[]>([]);
  readonly settings = signal<AppSettings | null>(null);
  readonly loaded = signal(false);
  readonly loadFailed = signal(false);
  readonly notice = signal<Notice | null>(null);
  readonly bulk = signal<BulkResult | null>(null);
  readonly working = signal(false);
  readonly tempPassword = signal<{ name: string; password: string } | null>(null);
  readonly pending = computed(() => this.users().filter((u) => u.status === 'pending'));

  /** What a row's select shows while its change is on its way. It goes only after the reload, so the select ends
   * on what the server holds: the new choice, or the old one after a refusal. */
  private readonly shown = signal<Readonly<Record<number, Shown>>>({});

  ngOnDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  load(): void {
    void this.reload();
    // without one of these its choices stay empty, and the rest of the page still works
    this.access.listProfiles().then((profiles) => this.profiles.set(profiles), () => undefined);
    this.org.load().then((org) => this.titles.set(org.titles), () => undefined);
    this.settingsSvc.load().then((settings) => this.settings.set(settings), () => undefined);
  }

  async reload(): Promise<void> {
    try {
      this.users.set(await firstValueFrom(this.api.get<User[]>('/users')));
      this.loaded.set(true);
      this.loadFailed.set(false);
    } catch {
      this.loadFailed.set(true);
    }
  }

  isMe(u: User): boolean {
    return u.id === this.me?.id;
  }

  profileOf(u: User): number | null {
    const shown = this.shown()[u.id];
    return (shown && 'profile_id' in shown ? shown.profile_id : u.profile_id) ?? null;
  }

  titleOf(u: User): number | null {
    const shown = this.shown()[u.id];
    return (shown && 'job_title_id' in shown ? shown.job_title_id : u.job_title_id) ?? null;
  }

  profileName(id: number | null): string {
    return this.profiles().find((p) => p.id === id)?.name ?? 'No profile';
  }

  say(text: string, bad = false): void {
    if (this.timer) clearTimeout(this.timer);
    this.notice.set({ text, bad });
    this.timer = setTimeout(() => this.notice.set(null), NOTICE_MS);
  }

  async setJobTitle(u: User, job_title_id: number | null): Promise<void> {
    this.show(u, { job_title_id });
    await this.act(() => this.patch(u, { job_title_id }), `Could not set the job title for ${u.full_name}.`);
    this.unshow(u);
  }

  async setProfile(u: User, profile_id: number): Promise<void> {
    this.show(u, { profile_id });
    await this.act(() => this.access.setUserProfile(u.id, profile_id), `Could not change ${u.full_name}'s profile.`);
    this.unshow(u);
  }

  /** Saves what was changed in the panel. Returns what went wrong, or null. */
  async save(u: User, changes: PersonChanges, profileId: number | null): Promise<string | null> {
    try {
      if (Object.keys(changes).length) await this.patch(u, changes);
      if (profileId !== null && profileId !== u.profile_id) await this.access.setUserProfile(u.id, profileId);
      this.say(`${changes.full_name ?? u.full_name} is saved.`);
      return null;
    } catch (error) {
      return parseErrorDetail(error) ?? `Could not save ${u.full_name}.`;
    } finally {
      await this.reload();
    }
  }

  approve(u: User, profile_id: number | null): Promise<void> {
    return this.act(() => this.post(u, 'approve', { profile_id }), `Could not approve ${u.full_name}.`, `${u.full_name} can sign in now.`);
  }

  /** Sends no profile, so that the server keeps the one they have. */
  reactivate(u: User): Promise<void> {
    return this.act(() => this.post(u, 'approve', {}), `Could not re-activate ${u.full_name}.`, `${u.full_name} can sign in again.`);
  }

  deactivate(u: User): Promise<void> {
    return this.act(() => this.post(u, 'disable'), `Could not deactivate ${u.full_name}.`, `${u.full_name} is deactivated.`);
  }

  async remove(u: User): Promise<void> {
    if (!confirm(`Permanently delete ${u.full_name}? This cannot be undone.`)) return;
    await this.act(() => firstValueFrom(this.api.delete(`/users/${u.id}`)), `Could not delete ${u.full_name}.`, `${u.full_name} is deleted.`);
  }

  async resetPassword(u: User): Promise<void> {
    if (!confirm(`Reset password for ${u.full_name}? A temporary password will be generated.`)) return;
    await this.act(async () => {
      const { temp_password } = (await this.post(u, 'reset-password')) as { temp_password: string };
      this.tempPassword.set({ name: u.full_name, password: temp_password });
    }, 'Could not reset the password.');
  }

  async viewAs(u: User): Promise<void> {
    try {
      await this.auth.startViewAs(u.id);
      await this.router.navigate(['/dashboard']);
    } catch {
      this.say(`Could not start viewing as ${u.full_name}.`, true);
    }
  }

  async setProfileOfAll(people: readonly User[], profile: AccessProfileSummary): Promise<void> {
    const count = people.length === 1 ? people[0].full_name : `${people.length} people`;
    if (!confirm(`Give ${count} the profile ${profile.name}?`)) return;
    await this.each(people, `given the profile ${profile.name}`, (u) => this.access.setUserProfile(u.id, profile.id));
  }

  async deactivateAll(people: readonly User[]): Promise<void> {
    const count = people.length === 1 ? people[0].full_name : `${people.length} people`;
    if (!confirm(`Deactivate ${count}? They can no longer sign in until you re-activate them.`)) return;
    await this.each(people, 'deactivated', (u) => this.post(u, 'disable'));
  }

  /** One after the other, each its own request: the server checks every one, and one refusal stops no other. */
  private async each(people: readonly User[], what: string, change: (u: User) => Promise<unknown>): Promise<void> {
    if (this.working()) return;
    this.working.set(true);
    this.bulk.set(null);
    const failed: { id: number; name: string; why: string }[] = [];
    for (const u of people) {
      try {
        await change(u);
      } catch (error) {
        failed.push({ id: u.id, name: u.full_name, why: parseErrorDetail(error) ?? 'The server did not answer. Try again.' });
      }
    }
    await this.reload();
    this.bulk.set({ what, done: people.length - failed.length, failed });
    this.working.set(false);
  }

  private async act(change: () => Promise<unknown>, fallback: string, done = ''): Promise<void> {
    try {
      await change();
      if (done) this.say(done);
    } catch (error) {
      this.say(parseErrorDetail(error) ?? fallback, true);
    }
    await this.reload();
  }

  private patch(u: User, changes: PersonChanges): Promise<unknown> {
    return firstValueFrom(this.api.patch(`/users/${u.id}`, changes));
  }

  private post(u: User, act: string, body?: object): Promise<unknown> {
    return firstValueFrom(this.api.post(`/users/${u.id}/${act}`, body));
  }

  private show(u: User, change: Shown): void {
    this.shown.update((all) => ({ ...all, [u.id]: { ...all[u.id], ...change } }));
  }

  private unshow(u: User): void {
    this.shown.update(({ [u.id]: _done, ...rest }) => rest);
  }
}
