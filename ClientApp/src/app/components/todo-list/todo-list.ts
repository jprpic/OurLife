import { Component, input, output } from '@angular/core';

import { TodoItem } from '../../models/todo.model';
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
}
