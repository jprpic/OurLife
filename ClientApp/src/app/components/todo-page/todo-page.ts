import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { interval } from 'rxjs';

import { TodoItem } from '../../models/todo.model';
import { HouseholdContextService } from '../../services/household-context.service';
import { TodoService, TodoWriteError } from '../../services/todo.service';
import { mergeSyncState } from '../../utils/sync-feedback.utils';
import { TodoArchiveComponent } from '../todo-archive/todo-archive';
import { TodoListComponent } from '../todo-list/todo-list';

const DONE_THRESHOLD_MS = 5 * 60 * 1000;

export function isTodoDone(todo: Pick<TodoItem, 'completedAt'>, now: number = Date.now()): boolean {
    if (!todo.completedAt) return false;
    return now - new Date(todo.completedAt).getTime() >= DONE_THRESHOLD_MS;
}

export function isTodoActive(todo: Pick<TodoItem, 'completedAt'>, now: number = Date.now()): boolean {
    return !todo.completedAt || !isTodoDone(todo, now);
}

export function toggleFavorite<T extends Pick<TodoItem, 'favorite'>>(todo: T): T {
    return { ...todo, favorite: !todo.favorite };
}

export function toggleTodoCompletion<T extends Pick<TodoItem, 'completedAt' | 'favorite'>>(todo: T, isComplete: boolean, now: number = Date.now()): T {
    if (isComplete) {
        return {
            ...todo,
            completedAt: new Date().toISOString(),
        };
    }

    if (!todo.completedAt) {
        return todo;
    }

    return {
        ...todo,
        completedAt: null,
        favorite: isTodoDone(todo, now) ? false : todo.favorite,
    };
}

export function sortActiveTodos(todos: readonly TodoItem[]): TodoItem[] {
    return [...todos]
        .filter((todo) => isTodoActive(todo))
        .sort((a, b) => {
            if (a.favorite !== b.favorite) {
                return Number(b.favorite) - Number(a.favorite);
            }

            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });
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
    private readonly context = inject(HouseholdContextService);
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);
    protected readonly todos = signal<TodoItem[]>([]);
    protected readonly draft = signal('');
    protected readonly now = signal(Date.now());
    protected readonly error = signal<string | null>(null);
    protected readonly readStatus = signal<'live' | 'local' | 'cached' | null>(null);
    protected readonly cachedAt = signal<string | null>(null);
    protected readonly archivePageSize = signal(10);
    protected readonly activeTodos = computed(() => sortActiveTodos(this.todos()).filter((todo) => isTodoActive(todo, this.now())));
    protected readonly archivedTodos = computed(() => this.todos()
        .filter((todo) => isTodoDone(todo, this.now()))
        .sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)));

    constructor() {
        effect(() => {
            this.context.activeContext();
            void this.loadTodos();
        });
        effect(() => {
            const version = this.todoService.syncVersion();
            if (version === 0) return;
            void this.refreshSyncState();
        });
        interval(60_000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.now.set(Date.now()));
    }

    protected updateDraft(value: string): void { this.draft.set(value); }

    protected async addTodo(): Promise<void> {
        const title = this.draft().trim();
        if (!title) return;
        try {
            this.todos.set(await this.todoService.addTodo(title));
            this.error.set(null);
            this.draft.set('');
        } catch (error) {
            this.setError(error);
        }
    }

    protected async toggleTodo(id: string): Promise<void> {
        try {
            this.todos.set(await this.todoService.toggleTodo(id));
            this.error.set(null);
        } catch (error) {
            this.setError(error);
        }
    }

    protected async toggleTodoFavorite(id: string): Promise<void> {
        try {
            this.todos.set(await this.todoService.toggleTodoFavorite(id));
            this.error.set(null);
        } catch (error) {
            this.setError(error);
        }
    }

    protected openTodo(id: string): void {
        this.router.navigateByUrl(`/todo/${id}`);
    }

    protected loadMore(): void { this.archivePageSize.update((size) => size + 10); }

    private async loadTodos(): Promise<void> {
        try {
            const result = await this.todoService.getTodos();
            const todos = Array.isArray(result) ? result : result.items;
            this.todos.set(todos);
            if (!Array.isArray(result)) {
                this.readStatus.set(result.source === 'cached'
                    ? 'cached'
                    : result.source === 'local' || result.source === 'personal' ? 'local' : 'live');
                this.cachedAt.set(result.source === 'cached' ? result.cachedAt : null);
            } else {
                this.readStatus.set('live');
                this.cachedAt.set(null);
            }
            this.error.set(null);
        } catch (error) {
            this.todos.set([]);
            this.setError(error);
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
