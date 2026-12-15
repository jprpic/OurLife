import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { interval } from 'rxjs';

import { TodoItem } from '../../models/todo.model';
import { HouseholdContextService } from '../../services/household-context.service';
import { TodoService, TodoWriteError } from '../../services/todo.service';
import { mergeSyncState } from '../../utils/sync-feedback.utils';
import { buildCalendarMonth, CalendarDayCell, isValidCalendarDate } from '../../utils/todo-calendar.utils';
import { sortActiveTodos } from '../../utils/todo-completion.utils';
import { localCalendarDate } from '../../utils/todo-due-date.utils';
import { SyncStatusComponent } from '../sync-status/sync-status';
import { TodoControlIconComponent } from '../todo-control-icon/todo-control-icon';

@Component({
    selector: 'app-calendar-page',
    standalone: true,
    imports: [SyncStatusComponent, TodoControlIconComponent],
    templateUrl: './calendar-page.html',
    styleUrl: './calendar-page.css',
})
export class CalendarPageComponent {
    private readonly todoService = inject(TodoService);
    private readonly context = inject(HouseholdContextService);
    private readonly router = inject(Router);
    private readonly route = inject(ActivatedRoute);
    private readonly destroyRef = inject(DestroyRef);

    protected readonly todos = signal<TodoItem[]>([]);
    protected readonly now = signal(Date.now());
    protected readonly error = signal<string | null>(null);
    protected readonly selectedDate = signal<string>(this.initialSelectedDate());

    protected readonly activeTodos = computed(() => sortActiveTodos(this.todos(), this.now()));
    protected readonly calendar = computed(() => buildCalendarMonth(
        this.now(),
        this.selectedDate(),
        this.activeTodos(),
    ));
    protected readonly selectedCell = computed(() => this.calendar().weeks
        .flat()
        .find((cell) => cell.isSelected) ?? null);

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
        interval(1_000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.now.set(Date.now()));
    }

    protected selectDay(date: string): void {
        this.selectedDate.set(date);
    }

    protected showPreviousMonth(): void {
        this.selectedDate.set(this.calendar().previousMonthDate);
    }

    protected showNextMonth(): void {
        this.selectedDate.set(this.calendar().nextMonthDate);
    }

    protected goBack(): void {
        void this.router.navigateByUrl('/todo', { replaceUrl: true });
    }

    protected openTodo(todo: TodoItem): void {
        void this.router.navigateByUrl(`/todo/${todo.id}?from=calendar&date=${this.selectedDate()}`);
    }

    protected dayAriaLabel(cell: CalendarDayCell): string {
        const count = cell.todos.length;
        return `${cell.fullDateLabel}, ${count} ${count === 1 ? 'todo' : 'todos'} due`;
    }

    private initialSelectedDate(): string {
        const raw = this.route.snapshot.queryParamMap.get('date');
        return isValidCalendarDate(raw) ? raw : localCalendarDate(this.now());
    }

    private async loadTodos(): Promise<void> {
        try {
            const result = await this.todoService.getTodos();
            const todos = Array.isArray(result) ? result : result.items;
            this.todos.set(todos);
            this.error.set(null);
        } catch (error) {
            this.todos.set([]);
            this.setError(error);
        }
    }

    /**
     * Refreshes only the sync status fields after a settled sync attempt, so the
     * calendar never reorders or clears while a background acknowledgment arrives.
     */
    private async refreshSyncState(): Promise<void> {
        try {
            const result = await this.todoService.getTodos();
            const fresh = Array.isArray(result) ? result : result.items;
            this.todos.update((todos) => mergeSyncState(todos, fresh));
        } catch {
            // Keep the visible todos and selection; the next settled sync attempt refreshes again.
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
