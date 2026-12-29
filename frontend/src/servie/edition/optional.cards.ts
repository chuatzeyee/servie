import { ChangeDetectionStrategy, Component } from '@angular/core';
import { AiCardComponent } from '@servie/admin/ai-card.component';
import { OrganisationCardComponent } from '@servie/admin/organisation-card.component';

/* Takes the place of src/app/features/admin/optional.cards.ts. */

export { AddPeopleComponent } from '@servie/admin/add-people.component';

@Component({
  selector: 'app-hosted-cards',
  standalone: true,
  imports: [AiCardComponent, OrganisationCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<servie-ai-card /><servie-organisation-card />`,
})
export class HostedCardsComponent {}
