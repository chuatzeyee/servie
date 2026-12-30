import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../../core/auth.service';
import { AppSettings } from '../../../core/models';
import { OrgProfileService } from '../../../core/org-profile.service';
import { parseErrorDetail } from '../admin-error.util';
import { SettingsService } from '../settings.service';
import { DATASET_KEYS, FIELD_NAMES, FieldKey, LineKey, MAX_HOURS, MIN_HOURS, REQUIRED, isDataset } from './fields';

type Draft = Partial<AppSettings>;
const COULD_NOT = 'Could not save the settings. Try again.';

/** As the servers save a line: without the space around it. */
const clean = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(clean(a)) === JSON.stringify(clean(b));

/**
 * The settings as they are saved, and what has been changed on the page and not saved yet. One save sends every
 * change together, so the server takes all of them or none. Provided by the Settings tab.
 */
@Injectable()
export class SettingsDraft {
  private readonly svc = inject(SettingsService);
  private readonly org = inject(OrgProfileService);
  private readonly auth = inject(AuthService);

  readonly saved = signal<AppSettings | null>(null);
  private readonly draft = signal<Draft>({});
  /** What the page shows: the changes over the saved values. Read it only once `saved` is there. */
  readonly shown = computed<AppSettings>(() => ({ ...this.saved()!, ...this.draft() }));
  readonly changed = computed<FieldKey[]>(() => {
    const saved = this.saved();
    if (!saved) return [];
    const { dataset_labels: labels, ...rest } = this.draft();
    return [
      ...(Object.keys(rest) as (keyof typeof rest)[]).filter((key) => !same(rest[key], saved[key])),
      ...DATASET_KEYS.filter((key) => labels && !same(labels[key], saved.dataset_labels[key])),
    ] as FieldKey[];
  });
  readonly changedNames = computed(() => this.changed().map((key) => FIELD_NAMES[key]).join(', '));
  /** Why a field was refused, by its key. */
  readonly errors = signal<Readonly<Record<string, string>>>({});
  /** Why the save was refused, when that is not about one field. */
  readonly failed = signal('');
  readonly busy = signal(false);

  line(key: LineKey): string {
    return isDataset(key) ? this.shown().dataset_labels[key] : this.shown()[key];
  }

  setLine(key: LineKey, value: string): void {
    if (isDataset(key)) this.set({ dataset_labels: { ...this.shown().dataset_labels, [key]: value } }, key);
    else this.set({ [key]: value }, key);
  }

  set(change: Draft, field: string = Object.keys(change)[0]): void {
    this.draft.update((draft) => ({ ...draft, ...change }));
    this.errors.update((errors) => without(errors, [field]));
    this.failed.set('');
  }

  /** Saved another way, at once: a module's switch, the logo. */
  accept(saved: AppSettings): void {
    this.saved.set(saved);
  }

  discard(): void {
    this.draft.set({});
    this.errors.set({});
    this.failed.set('');
  }

  /** True when everything is saved. */
  async save(): Promise<boolean> {
    const changed = this.changed();
    if (this.busy()) return false;
    if (!changed.length) return true;
    const wrong = this.check(changed);
    this.errors.set(wrong);
    this.failed.set('');
    if (Object.keys(wrong).length) return false;

    const sent = this.draft();
    this.busy.set(true);
    try {
      this.saved.set(await this.svc.patch(this.body(changed)));
      // what was typed while it was on its way is still a change
      this.draft.update((draft) => Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== sent[key as keyof Draft])));
    } catch (error: unknown) {
      this.report(error);
      return false;
    } finally {
      this.busy.set(false);
    }
    // the pages show the new names at once; that they could not be read again is no failure of the save
    await Promise.allSettled([this.org.load(), this.auth.refresh()]);
    return true;
  }

  private body(changed: readonly FieldKey[]): Draft {
    const shown = this.shown();
    const keys = new Set(changed.map((key) => (isDataset(key) ? 'dataset_labels' : key)) as (keyof AppSettings)[]);
    const { interaction, incident } = shown.dataset_labels;
    const all = { ...shown, dataset_labels: { interaction: interaction.trim(), incident: incident.trim() } };
    return Object.fromEntries([...keys].map((key) => [key, clean(all[key])]));
  }

  private check(changed: readonly FieldKey[]): Record<string, string> {
    const wrong: Record<string, string> = {};
    for (const key of changed) {
      if (REQUIRED.has(key) && !this.line(key as LineKey).trim()) wrong[key] = "This can't be empty.";
    }
    const hours = this.shown().session_hours;
    if (changed.includes('session_hours') && !(Number.isInteger(hours) && hours >= MIN_HOURS && hours <= MAX_HOURS)) {
      wrong['session_hours'] = `Enter a whole number between ${MIN_HOURS} and ${MAX_HOURS}.`;
    }
    return wrong;
  }

  /** Beside the fields that the server names, and in the save bar for the rest. */
  private report(error: unknown): void {
    const detail = (error as { error?: { detail?: unknown } } | null)?.error?.detail;
    const faults = Array.isArray(detail) ? (detail as { loc?: unknown[]; msg?: string }[]) : [];
    const named = faults.flatMap(({ loc = [], msg = '' }) => {
      const key = loc.map(String).reverse().find((part) => part in FIELD_NAMES);
      return key && msg ? [[key, msg.replace(/^Value error, /, '')] as const] : [];
    });
    this.errors.set(Object.fromEntries(named));
    const all = named.length === faults.length && faults.length > 0;
    this.failed.set(all ? 'Nothing was saved. Check the marked fields.' : parseErrorDetail(error) ?? COULD_NOT);
  }
}

function without<T extends object>(from: T, keys: readonly PropertyKey[]): T {
  return Object.fromEntries(Object.entries(from).filter(([key]) => !keys.includes(key))) as T;
}
