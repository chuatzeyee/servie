import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { Envelope } from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private base = '/api';

  get<T>(path: string, params?: Record<string, string | number | boolean>): Observable<T> {
    return this.http
      .get<Envelope<T>>(`${this.base}${path}`, { params: params as never })
      .pipe(map((e) => e.data));
  }

  post<T>(path: string, body?: unknown): Observable<T> {
    return this.http.post<Envelope<T>>(`${this.base}${path}`, body ?? {}).pipe(map((e) => e.data));
  }

  patch<T>(path: string, body: unknown): Observable<T> {
    return this.http.patch<Envelope<T>>(`${this.base}${path}`, body).pipe(map((e) => e.data));
  }

  put<T>(path: string, body: unknown): Observable<T> {
    return this.http.put<Envelope<T>>(`${this.base}${path}`, body).pipe(map((e) => e.data));
  }

  delete<T>(path: string): Observable<T> {
    return this.http.delete<Envelope<T>>(`${this.base}${path}`).pipe(map((e) => e.data));
  }
}
