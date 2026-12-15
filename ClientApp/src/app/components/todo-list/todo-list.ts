import { Component, input, output } from '@angular/core';

import { TodoItem } from '../../models/todo.model';
import { formatTodoDueDate, isTodoDueDateOverdue } from '../../utils/todo-due-date.utils';
import { SyncStatusComponent } from '../sync-status/sync-status';
import { TodoControlIconComponent } from '../todo-control-icon/todo-control-icon';

@Component({
    selector: 'app-todo-list',
    standalone: true,
    imports: [SyncStatusComponent, TodoControlIconComponent],
    templateUrl: './todo-list.html',
    styleUrl: './todo-list.css',
})
export class TodoListComponent {
    readonly todos = input.required<TodoItem[]>();
    readonly now = input.required<number>();
    readonly todoToggled = output<string>();
    readonly todoFavoriteToggled = output<string>();
    readonly todoSelected = output<string>();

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
