import { ChangeDetectionStrategy, Component, output } from '@angular/core';

/* What Admin has only in Servie, where src/servie/edition/optional.cards.ts takes this file's place: adding
   people by e-mail, and what an organisation does with its own data. Here people register themselves, and
   whoever runs the server has the database. */

@Component({ selector: 'app-add-people', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
export class AddPeopleComponent {
  readonly added = output<void>();
}

@Component({ selector: 'app-hosted-cards', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
export class HostedCardsComponent {}
