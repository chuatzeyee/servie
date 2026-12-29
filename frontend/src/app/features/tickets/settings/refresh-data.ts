import { TicketsStore } from '../state/tickets-store';

/**
 * Call after anything that changes stored tickets or coverage (reclassify, AI classify, upload, batch delete,
 * gap acknowledgement), so Brief / Explore / Trends do not keep showing cached answers for the same period.
 */
export function refreshTicketData(store: TicketsStore): void {
  store.invalidate();
}
