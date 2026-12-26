import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, output } from '@angular/core';

import { TodoItem } from '../../models/todo.model';
import { groupTodosByDueDate } from '../../utils/todo-due-date-groups.utils';
import { formatTodoDueDate, isTodoDueDateOverdue } from '../../utils/todo-due-date.utils';
import { SyncStatusComponent } from '../sync-status/sync-status';
import { TodoControlIconComponent } from '../todo-control-icon/todo-control-icon';

@Component({
    selector: 'app-todo-list',
    standalone: true,
    imports: [NgTemplateOutlet, SyncStatusComponent, TodoControlIconComponent],
    templateUrl: './todo-list.html',
    styleUrl: './todo-list.css',
})
export class TodoListComponent {
    readonly todos = input.required<TodoItem[]>();
    readonly now = input.required<number>();
    readonly grouped = input(false);
    readonly todoToggled = output<string>();
    readonly todoFavoriteToggled = output<string>();
    readonly todoSelected = output<string>();
    readonly groupingToggled = output<boolean>();
    readonly calendarOpened = output<void>();
    protected readonly groups = computed(() => groupTodosByDueDate(this.todos(), this.now()));

    protected toggleGrouping(): void {
        this.groupingToggled.emit(!this.grouped());
    }

    protected openCalendar(): void {
        this.calendarOpened.emit();
    }

    protected activateTodo(id: string): void {
        this.todoSelected.emit(id);
    }

    protected toggleTodo(id: string, event?: Event): void {
        event?.stopPropagation();
        this.todoToggled.emit(id);
    }

    protected toggleFavorite(id: string, event?: Event): void {
        event?.stopPropagation();
        this.todoFavoriteToggled.emit(id);
    }

    protected formatDueDate(dueDate: string): string {
        return formatTodoDueDate(dueDate);
    }

    protected isDueDateOverdue(todo: TodoItem): boolean {
        return isTodoDueDateOverdue(todo.dueDate, this.now());
    }
}
