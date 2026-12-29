import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Summary, summaryPicture } from '../../../../hosted/summary-picture/picture.ts';

/** The one-page summary: the function gives the figures, and the picture is drawn here. */
export async function drawSummary(http: HttpClient, params: HttpParams): Promise<Blob> {
  return summaryPicture((await firstValueFrom(http.get<{ data: Summary }>('/api/tickets/mobile-summary', { params }))).data);
}
