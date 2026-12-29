import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { ChecklistItem, Comment, Task, TaskStatus, User } from '../../core/models';

export interface TaskFilters {
  involving?: number;
  category?: string;
  status_?: string;
  tag?: string;
  overdue?: boolean;
  huddle_flag?: boolean;
  q?: string;
}

export interface TaskPayload {
  title: string;
  description: string;
  category: string | null; // null: the server picks one
  status: TaskStatus;
  priority: string;
  start_date: string | null;
  end_date: string | null;
  approval_needed: string;
  approval_due: string | null;
  blocked_on: string;
  support_needed: string;
  accesses_needed: string;
  external_stakeholders: string;
  raise_at_huddle: boolean;
  recurring: string;
  collaborator_ids: number[];
  tags: string[];
  checklist: { text: string; done: boolean }[];
  milestones: { label: string; due_date: string | null; done: boolean }[];
}

@Injectable({ providedIn: 'root' })
export class TaskService {
  private api = inject(ApiService);

  list(filters: TaskFilters = {}): Observable<Task[]> {
    const params: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(filters)) {
      if (v !== undefined && v !== null && v !== '') {
        params[k] = v as string | number | boolean;
      }
    }
    return this.api.get<Task[]>('/tasks', params);
  }

  get(id: number): Observable<Task> {
    return this.api.get<Task>(`/tasks/${id}`);
  }

  create(body: Partial<TaskPayload> & { title: string }): Observable<Task> {
    return this.api.post<Task>('/tasks', body);
  }

  update(id: number, body: Partial<TaskPayload>): Observable<Task> {
    return this.api.patch<Task>(`/tasks/${id}`, body);
  }

  setStatus(id: number, status: TaskStatus): Observable<Task> {
    return this.api.patch<Task>(`/tasks/${id}/status`, { status });
  }

  remove(id: number): Observable<void> {
    return this.api.delete<void>(`/tasks/${id}`);
  }

  addComment(id: number, body: string): Observable<Comment> {
    return this.api.post<Comment>(`/tasks/${id}/comments`, { body });
  }
  // Comment here is the app model (core/models), not the DOM Comment node.

  replaceChecklist(id: number, items: ChecklistItem[]): Observable<Task> {
    return this.api.put<Task>(
      `/tasks/${id}/checklist`,
      items.map(({ text, done }) => ({ text, done })),
    );
  }

  replaceMilestones(
    id: number,
    items: { label: string; due_date: string | null; done: boolean }[],
  ): Observable<Task> {
    return this.api.put<Task>(`/tasks/${id}/milestones`, items);
  }

  tags(): Observable<string[]> {
    return this.api.get<string[]>('/tasks/tags');
  }

  users(): Observable<User[]> {
    return this.api.get<User[]>('/users');
  }

  dependencies(id: number): Observable<{
    blocked_by: { id: number; depends_on: Task }[];
    blocks: { id: number; task: Task }[];
  }> {
    return this.api.get(`/tasks/${id}/dependencies`);
  }

  addDependency(id: number, dependsOnId: number): Observable<void> {
    return this.api.post<void>(`/tasks/${id}/dependencies`, { depends_on_id: dependsOnId });
  }

  removeDependency(id: number, dependencyId: number): Observable<void> {
    return this.api.delete<void>(`/tasks/${id}/dependencies/${dependencyId}`);
  }

  activity(id: number): Observable<
    { id: number; action: string; actor: User | null; detail: string; at: string }[]
  > {
    return this.api.get(`/tasks/${id}/activity`);
  }
}
