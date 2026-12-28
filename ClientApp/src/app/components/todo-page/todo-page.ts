import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { interval } from 'rxjs';

import { TodoItem } from '../../models/todo.model';
import { HouseholdContextService } from '../../services/household-context.service';
import { CompletionCelebrationService } from '../../services/completion-celebration.service';
import { StartupLoadingService } from '../../services/startup-loading.service';
import { TodoService } from '../../services/todo.service';
import { describeScopedDataError } from '../../utils/scoped-data.utils';
import { ScopedCollection } from '../../utils/scoped-collection.utils';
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
    private readonly collection = new ScopedCollection<TodoItem>({
        context: this.context,
        startupLoading: this.startupLoading,
        read: () => this.todoService.getTodos(),
        syncVersion: () => this.todoService.syncVersion(),
    });
    protected readonly todos = this.collection.items;
    protected readonly loading = this.collection.loading;
    protected readonly draft = signal('');
    protected readonly now = signal(Date.now());
    protected readonly error = this.collection.error;
    protected readonly archivePageSize = signal(10);
    protected readonly groupByDate = signal(readGroupByDatePreference());
    protected readonly activeTodos = computed(() => sortActiveTodos(this.todos(), this.now()));
    protected readonly archivedTodos = computed(() => this.todos()
        .filter((todo) => isTodoDone(todo, this.now()))
        .sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)));

    constructor() {
        interval(1_000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.now.set(Date.now()));
    }

    protected updateDraft(value: string): void { this.draft.set(value); }

    protected async addTodo(): Promise<void> {
        const title = this.draft().trim();
        if (!title) return;
        try {
            this.todos.set(await this.todoService.addTodo(title));
            this.collection.invalidate();
            this.loading.set(false);
            this.error.set(null);
            this.draft.set('');
        } catch (error) {
            this.error.set(describeScopedDataError(error));
        }
    }

    protected async toggleTodo(id: string): Promise<void> {
        const target = this.todos().find((todo) => todo.id === id);
        const wasActive = !!target && !target.completedAt;
        try {
            this.todos.set(await this.todoService.toggleTodo(id));
            this.collection.invalidate();
            this.error.set(null);
            if (wasActive) this.celebration.play();
        } catch (error) {
            this.error.set(describeScopedDataError(error));
        }
    }

    protected async toggleTodoFavorite(id: string): Promise<void> {
        try {
            this.todos.set(await this.todoService.toggleTodoFavorite(id));
            this.collection.invalidate();
            this.error.set(null);
        } catch (error) {
            this.error.set(describeScopedDataError(error));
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
}
