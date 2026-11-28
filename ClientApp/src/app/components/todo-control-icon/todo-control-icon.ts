import { Component, input } from '@angular/core';

type TodoControlIconName = 'check' | 'star';

@Component({
    selector: 'app-todo-control-icon',
    standalone: true,
    templateUrl: './todo-control-icon.html',
    styleUrl: './todo-control-icon.css',
})
export class TodoControlIconComponent {
    readonly name = input.required<TodoControlIconName>();
}