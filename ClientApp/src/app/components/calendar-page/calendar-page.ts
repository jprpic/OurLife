import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { interval } from 'rxjs';

import { TodoItem } from '../../models/todo.model';
import { HouseholdContextService } from '../../services/household-context.service';
import { StartupLoadingService } from '../../services/startup-loading.service';
import { TodoService } from '../../services/todo.service';
import { ScopedCollection } from '../../utils/scoped-collection.utils';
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
    private readonly startupLoading = inject(StartupLoadingService);
    private readonly collection = new ScopedCollection<TodoItem>({
        context: this.context,
        startupLoading: this.startupLoading,
        read: () => this.todoService.getTodos(),
        syncVersion: () => this.todoService.syncVersion(),
    });

    protected readonly todos = this.collection.items;
    protected readonly loading = this.collection.loading;
    protected readonly now = signal(Date.now());
    protected readonly error = this.collection.error;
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
}
