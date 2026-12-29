import { HttpClient, HttpErrorResponse, HttpParams, HttpResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, of } from 'rxjs';
import { HOSTED } from '../../../core/edition';
import { FileWork } from '../../../core/file-work';
import {
  BackfillPlan,
  Analysis,
  Dataset,
  Explain,
  Facets,
  GapAckIn,
  ImportMatch,
  ImportPreview,
  ImportSystem,
  Insight,
  InsightQuery,
  Paged,
  PeriodQuery,
  QualityReport,
  ReclassifyResult,
  Report,
  RowQuery,
  Rule,
  RuleIn,
  RulePreview,
  RuleTest,
  Sources,
  TicketRow,
  UploadResult,
} from '../models';
import { untilDone } from './until-done';

/** An answer, and how a long one goes on. */
interface Part<T, M> {
  data: T;
  meta?: M;
}
interface AiLabels {
  candidates: number;
  updated: number;
  incomplete: boolean;
}

const BASE = '/api/tickets';

interface Envelope<T> {
  success: boolean;
  data: T;
  error: string | null;
  meta?: { total: number; page: number; limit: number };
}

/** Body of POST /coverage/acks. */
export interface GapAck {
  id: number;
  dataset: Dataset;
  date_from: string;
  date_to: string;
  reason: string;
}

export interface ReportQuery {
  date_from: string;
  date_to: string;
  teams: string[]; // [] = all teams
}

export interface RuleTestIn {
  text: string;
  incident_type?: string;
  category?: string;
  subcategory?: string;
}

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

/** Query params with empty strings, null and undefined omitted; arrays become comma lists. */
export function toHttpParams(query: object): HttpParams {
  return (Object.entries(query) as [string, unknown][]).reduce((params, [key, value]) => {
    const text = Array.isArray(value)
      ? value.join(',')
      : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : '';
    return text === '' ? params : params.set(key, text);
  }, new HttpParams());
}

/** A user-facing message from an API error ({error} envelope or FastAPI {detail}). */
export function apiErrorMessage(e: unknown, fallback: string): string {
  if (!(e instanceof HttpErrorResponse)) return fallback;
  const body: unknown = e.error;
  if (body && typeof body === 'object') {
    const { error, detail } = body as { error?: unknown; detail?: unknown };
    if (typeof error === 'string' && error) return error;
    if (typeof detail === 'string' && detail) return detail;
  }
  if (e.status === 0) return 'Cannot reach the server. Check your connection.';
  return fallback;
}

function filenameFrom(disposition: string | null): string | null {
  const match = disposition?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  return match ? decodeURIComponent(match[1]) : null;
}

@Injectable({ providedIn: 'root' })
export class TicketsApi {
  private readonly http = inject(HttpClient);
  private readonly files = inject(FileWork);

  // ---- analysis ----
  insight(q: InsightQuery): Observable<Insight> {
    return this.get<Insight>('/insight', q);
  }

  analyse(q: InsightQuery): Observable<Analysis> {
    return this.post<Analysis>('/analyse', {}, q);
  }

  /** Topics 'Hide alerts' leaves out as not IT demand, besides monitoring alerts. */
  exclusions(): Observable<string[]> {
    return this.get<string[]>('/exclusions');
  }

  /** Every topic of the period the picker can offer, with its tickets and whether it is excluded. */
  exclusionTopics(q: PeriodQuery): Observable<{ label: string; count: number; excluded: boolean }[]> {
    return this.get<{ label: string; count: number; excluded: boolean }[]>('/exclusions/topics', q);
  }

  setExclusions(topics: string[]): Observable<string[]> {
    return this.http.put<Envelope<string[]>>(`${BASE}/exclusions`, { topics }).pipe(map((e) => e.data));
  }

  facets(q: PeriodQuery): Observable<Facets> {
    return this.get<Facets>('/facets', q);
  }

  rows(q: RowQuery): Observable<Paged<TicketRow>> {
    return this.http
      .get<Envelope<TicketRow[]>>(`${BASE}/rows`, { params: toHttpParams(q) })
      .pipe(
        map((e) => ({
          rows: e.data,
          total: e.meta?.total ?? e.data.length,
          page: e.meta?.page ?? q.page,
          limit: e.meta?.limit ?? q.limit,
        })),
      );
  }

  explain(id: number): Observable<Explain> {
    return this.get<Explain>(`/rows/${id}/explain`);
  }

  download(q: RowQuery): Observable<DownloadedFile> {
    const fallback = `tickets_${q.scope || 'all'}_${q.date_from || 'start'}_${q.date_to || 'end'}.xlsx`;
    return this.http
      .get(`${BASE}/download`, {
        params: toHttpParams({ ...q, page: undefined, limit: undefined }),
        responseType: 'blob',
        observe: 'response',
      })
      .pipe(
        map((res: HttpResponse<Blob>) => ({
          blob: res.body ?? new Blob(),
          filename: filenameFrom(res.headers.get('Content-Disposition')) ?? fallback,
        })),
      );
  }

  // ---- data sources ----
  sources(): Observable<Sources> {
    return this.get<Sources>('/sources');
  }

  /** Past months the Send to SVCLand bookmark should export again. */
  backfill(): Observable<BackfillPlan> {
    return this.get<BackfillPlan>('/backfill');
  }

  /** With a confirmed match, an export from any system; without, a ServiceNow one. */
  upload(file: File, from?: { system: string; match: ImportMatch }): Observable<UploadResult> {
    const form = new FormData();
    form.append('file', file);
    if (from) {
      form.append('system', from.system);
      form.append('mapping', JSON.stringify(from.match.mapping));
      form.append('dataset', from.match.dataset);
      if (from.match.date_order) form.append('date_order', from.match.date_order);
    }
    return this.files.importTickets(form);
  }

  importSystems(): Observable<ImportSystem[]> {
    return this.get<ImportSystem[]>('/import/systems');
  }

  inspect(file: File, system: string): Observable<ImportPreview> {
    const form = new FormData();
    form.append('file', file);
    form.append('system', system);
    return this.files.inspectTickets(form);
  }

  deleteBatch(id: number): Observable<null> {
    return this.del(`/batches/${id}`);
  }

  ackGap(b: GapAckIn): Observable<GapAck> {
    return this.post<GapAck>('/coverage/acks', b);
  }

  unackGap(id: number): Observable<null> {
    return this.del(`/coverage/acks/${id}`);
  }

  // ---- rules ----
  rules(): Observable<Rule[]> {
    return this.get<Rule[]>('/rules');
  }

  /** Hits per rule id over the last `days` days (JSON object keys are strings). */
  ruleHits(days = 365): Observable<Record<string, number>> {
    const ask = (after: number | null): Observable<Part<Record<string, number>, { next?: number }>> =>
      this.http.get<Part<Record<string, number>, { next?: number }>>(`${BASE}/rules/hits`, { params: toHttpParams({ days, ...(after === null ? {} : { after }) }) });
    return untilDone<Part<Record<string, number>, { next?: number }>>(
      (before) => ask(before?.meta?.next ?? null),
      ({ meta }) => meta?.next !== undefined,
      (sum, { data }) => ({ data: Object.fromEntries(Object.entries(data).map(([rule, n]) => [rule, n + (sum.data[rule] ?? 0)])) }),
    ).pipe(map(({ data }) => data));
  }

  createRule(r: RuleIn): Observable<Rule> {
    return this.post<Rule>('/rules', r);
  }

  updateRule(id: number, r: RuleIn): Observable<Rule> {
    return this.http.put<Envelope<Rule>>(`${BASE}/rules/${id}`, r).pipe(map((e) => e.data));
  }

  deleteRule(id: number): Observable<null> {
    return this.del(`/rules/${id}`);
  }

  previewRule(r: RuleIn & { rule_id?: number }, days = 365): Observable<RulePreview> {
    return this.http
      .post<Part<RulePreview, { left?: number }>>(`${BASE}/rules/preview`, r, { params: toHttpParams({ days }) })
      .pipe(map(({ data, meta }) => (meta?.left ? { ...data, left: meta.left } : data)));
  }

  testRule(b: RuleTestIn): Observable<RuleTest> {
    return this.post<RuleTest>('/rules/test', b);
  }

  reclassify(): Observable<ReclassifyResult> {
    return untilDone<Part<ReclassifyResult, { left?: number }>>(
      () => this.http.post<Part<ReclassifyResult, { left?: number }>>(`${BASE}/reclassify`, {}),
      ({ meta }) => !!meta?.left,
      (_, whole) => whole, // each answer counts from the beginning
    ).pipe(map(({ data }) => data));
  }

  // ---- data quality / AI ----
  quality(q: PeriodQuery): Observable<QualityReport> {
    return this.get<QualityReport>('/quality', q);
  }

  aiCandidates(q: PeriodQuery): Observable<{ count: number }> {
    return this.get<{ count: number }>('/ai-classify/candidates', q);
  }

  /** Servie labels a few tickets with each call. It stops where a call brings nothing more, or is refused after
   * others were not: what was labelled by then stays. */
  aiClassify(q: PeriodQuery): Observable<AiLabels> {
    const ask = (): Observable<AiLabels> => this.post<AiLabels>('/ai-classify', {}, q);
    if (!HOSTED) return ask();
    return untilDone(
      (before) => (before ? ask().pipe(catchError(() => of({ candidates: 0, updated: 0, incomplete: true }))) : ask()),
      ({ incomplete, updated }) => incomplete && updated > 0,
      (sum, { updated, incomplete }) => ({ candidates: sum.candidates, updated: sum.updated + updated, incomplete }),
    );
  }

  // ---- reports ----
  report(q: ReportQuery): Observable<Report> {
    return this.get<Report>('/report', q);
  }

  reportPng(q: ReportQuery): Observable<Blob> {
    return this.files.summaryPicture(toHttpParams(q));
  }

  weeklyEmail(q: ReportQuery): Observable<{ subject: string; body: string }> {
    return this.get<{ subject: string; body: string }>('/weekly-email', q);
  }

  /** Trigger a browser download of a blob. */
  saveBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  // ---- helpers ----
  private get<T>(path: string, query: object = {}): Observable<T> {
    return this.http
      .get<Envelope<T>>(`${BASE}${path}`, { params: toHttpParams(query) })
      .pipe(map((e) => e.data));
  }

  private post<T>(path: string, body: unknown, query: object = {}): Observable<T> {
    return this.http
      .post<Envelope<T>>(`${BASE}${path}`, body, { params: toHttpParams(query) })
      .pipe(map((e) => e.data));
  }

  private del(path: string): Observable<null> {
    return this.http.delete<Envelope<null>>(`${BASE}${path}`).pipe(map(() => null));
  }
}
