import { Injectable, computed, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { HOSTED } from './edition';
import { TicketSystem } from './models';

const NONE: TicketSystem = { name: '', url: '', direct_upload: false };

/** The organisation's ticket system. It comes with the signed-in user, not with the profile, which is open to anyone. */
@Injectable({ providedIn: 'root' })
export class TicketSystemService {
  private readonly auth = inject(AuthService);
  private readonly system = computed(() => this.auth.user()?.ticket_system ?? NONE);

  /** An export is uploaded in one step, its columns known, rather than matched first. */
  readonly directUpload = computed(() => this.system().direct_upload);
  readonly incidentTypeField = computed(() => this.system().incident_type_field ?? '');
  /** In a sentence: 'ServiceNow', or 'the ticket system' while it has no name. */
  readonly name = computed(() => this.system().name || 'the ticket system');
  readonly named = computed(() => !!this.system().name);
  readonly exports = computed(() => (this.named() ? `${this.name()} exports` : 'ticket exports'));
  /** Where its pages send messages from; empty without an address. */
  readonly origin = computed(() => {
    try {
      return new URL(this.system().url).origin;
    } catch {
      return '';
    }
  });
  /** The Send to SVCLand bookmark runs in ServiceNow only. Servie has none: the tab it opens would be signed out. */
  readonly hasButton = computed(() => !HOSTED && !!this.origin() && /service-?now/i.test(`${this.system().name} ${this.system().url}`));
}
