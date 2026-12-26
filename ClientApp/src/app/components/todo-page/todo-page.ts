import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { interval } from 'rxjs';

import { TodoItem } from '../../models/todo.model';
import { HouseholdContextService } from '../../services/household-context.service';
import { CompletionCelebrationService } from '../../services/completion-celebration.service';
import { StartupLoadingService } from '../../services/startup-loading.service';
import { TodoService, TodoWriteError } from '../../services/todo.service';
import { mergeSyncState } from '../../utils/sync-feedback.utils';
import { isTodoDone, sortActiveTodos } from '../../utils/todo-completion.utils';
import { TodoArchiveComponent } from '../todo-archive/todo-archive';
import { TodoListComponent } from '../todo-list/todo-list';

export const TODO_GROUP_BY_DATE_STORAGE_KEY = 'ourlife-todo-group-by-date';

function readGroupByDatePreference(): boolean {
    try {
        return window.localStorage.getItem(TODO_GROUP_BY_DATE_STORAGE_KEY) === 'true';
    } catch {
        return false;
    }
}

function writeGroupByDatePreference(grouped: boolean): void {
    try {
        window.localStorage.setItem(TODO_GROUP_BY_DATE_STORAGE_KEY, grouped ? 'true' : 'false');
    } catch {
        // Storage is best-effort; the session toggle still applies.
    }
}

@Component({
    selector: 'app-todo-page',
    standalone: true,
    imports: [TodoListComponent, TodoArchiveComponent],
    templateUrl: './todo-page.html',
    styleUrl: './todo-page.css',
})
export class TodoPageComponent {
    private readonly todoService = inject(TodoService);
    private readonly celebration = inject(CompletionCelebrationService);
    private readonly context = inject(HouseholdContextService);
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);
    private readonly startupLoading = inject(StartupLoadingService);
    private readRevision = 0;
    private loadedContextKey: string | null = null;
    protected readonly todos = signal<TodoItem[]>([]);
    protected readonly loading = signal(true);
    protected readonly draft = signal('');
    protected readonly now = signal(Date.now());
    protected readonly error = signal<string | null>(null);
    protected readonly archivePageSize = signal(10);
    protected readonly groupByDate = signal(readGroupByDatePreference());
    protected readonly activeTodos = computed(() => sortActiveTodos(this.todos(), this.now()));
    protected readonly archivedTodos = computed(() => this.todos()
        .filter((todo) => isTodoDone(todo, this.now()))
        .sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)));

    constructor() {
        effect(() => this.startupLoading.report(this.loading()));
        effect(() => {
            const contextKey = this.contextKey();
            if (this.loadedContextKey === contextKey) return;
            this.loadedContextKey = contextKey;
            untracked(() => void this.loadTodos());
        });
        effect(() => {
            const version = this.todoService.syncVersion();
            if (version === 0) return;
            void this.refreshSyncState();
        });
        effect(() => {
            const version = this.context.refreshVersion();
            if (version === 0) return;
            untracked(() => void this.reloadTodosAfterRefresh());
        });
        interval(1_000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.now.set(Date.now()));
    }

    protected updateDraft(value: string): void { this.draft.set(value); }

    protected async addTodo(): Promise<void> {
        const title = this.draft().trim();
        if (!title) return;
        try {
            this.todos.set(await this.todoService.addTodo(title));
            this.readRevision++;
            this.loading.set(false);
            this.error.set(null);
            this.draft.set('');
        } catch (error) {
            this.setError(error);
        }
    }

    protected async toggleTodo(id: string): Promise<void> {
        const target = this.todos().find((todo) => todo.id === id);
        const wasActive = !!target && !target.completedAt;
        try {
            this.todos.set(await this.todoService.toggleTodo(id));
            this.readRevision++;
            this.error.set(null);
            if (wasActive) this.celebration.play();
        } catch (error) {
            this.setError(error);
        }
    }

    protected async toggleTodoFavorite(id: string): Promise<void> {
        try {
            this.todos.set(await this.todoService.toggleTodoFavorite(id));
            this.readRevision++;
            this.error.set(null);
        } catch (error) {
            this.setError(error);
        }
    }

    protected openTodo(id: string): void {
        this.router.navigateByUrl(`/todo/${id}`);
    }

    protected openCalendar(): void {
        this.router.navigateByUrl('/calendar');
    }

    protected setGroupByDate(grouped: boolean): void {
        this.groupByDate.set(grouped);
        writeGroupByDatePreference(grouped);
    }

    protected loadMore(): void { this.archivePageSize.update((size) => size + 10); }

    private contextKey(): string {
        const active = this.context.activeContext();
        return active.kind === 'household' ? `household:${active.id}` : 'personal';
    }

    private async loadTodos(): Promise<void> {
        const contextKey = this.contextKey();
        const revision = ++this.readRevision;
        this.loading.set(true);
        try {
            const result = await this.todoService.getTodos();
            if (revision !== this.readRevision || contextKey !== this.contextKey()) return;
            const todos = Array.isArray(result) ? result : result.items;
            this.todos.set(todos);
            this.error.set(null);
            this.loading.set(false);
        } catch (error) {
            if (revision !== this.readRevision || contextKey !== this.contextKey()) return;
            this.todos.set([]);
            this.setError(error);
            this.loading.set(false);
        }
    }

    /**
     * Re-reads Household data after a refresh pass without showing a loading state or
     * clearing visible content. Drafts, grouping, and archive paging stay untouched.
     */
    private async reloadTodosAfterRefresh(): Promise<void> {
        const contextKey = this.contextKey();
        const revision = ++this.readRevision;
        try {
            const result = await this.todoService.getTodos();
            if (revision !== this.readRevision || contextKey !== this.contextKey()) return;
            const todos = Array.isArray(result) ? result : result.items;
            this.todos.set(todos);
            this.error.set(null);
            this.loading.set(false);
        } catch {
            if (revision !== this.readRevision || contextKey !== this.contextKey()) return;
            // Keep the visible todos; a first read still pending must resolve its loading state.
            if (this.loading()) void this.loadTodos();
        }
    }

    /**
     * Refreshes only the sync status fields after a settled sync attempt, so the list
     * never reorders or clears while a background acknowledgment arrives.
     */
    private async refreshSyncState(): Promise<void> {
        try {
            const result = await this.todoService.getTodos();
            const fresh = Array.isArray(result) ? result : result.items;
            this.todos.update((todos) => mergeSyncState(todos, fresh));
        } catch {
            // Keep the visible todos; the next settled sync attempt refreshes the status again.
        }
    }

    private setError(error: unknown): void {
        if (error instanceof TodoWriteError) {
            this.error.set(error.reason === 'unavailable-membership'
                ? 'This Household membership is no longer available.'
                : 'Could not connect to Household data.');
            return;
        }
        this.error.set('Could not connect to Household data.');
    }
}
