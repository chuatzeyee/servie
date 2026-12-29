import { TicketSystemService } from './ticket-system.service';

/** For specs: a named ServiceNow with an address, whose exports upload in one step. */
export const SERVICENOW_ORIGIN = 'https://servicenow.example.com';
export const WITH_SERVICENOW = {
  provide: TicketSystemService,
  useValue: {
    directUpload: () => true, name: () => 'ServiceNow', named: () => true, exports: () => 'ServiceNow exports',
    origin: () => SERVICENOW_ORIGIN, hasButton: () => true, incidentTypeField: () => '',
  } satisfies Record<keyof TicketSystemService, () => unknown>,
};
