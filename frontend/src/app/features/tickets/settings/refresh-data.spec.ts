import { TicketsStore } from '../state/tickets-store';
import { refreshTicketData } from './refresh-data';

describe('refreshTicketData', () => {
  it('invalidates every store load', () => {
    const store = { invalidate: jasmine.createSpy('invalidate') };
    refreshTicketData(store as unknown as TicketsStore);
    expect(store.invalidate).toHaveBeenCalledTimes(1);
  });
});
