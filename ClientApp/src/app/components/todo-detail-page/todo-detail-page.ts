import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

import { TodoItem } from '../../models/todo.model';
import { TodoStep } from '../../models/todo-step.model';
import { TodoService } from '../../services/todo.service';
import { TodoControlIconComponent } from '../todo-control-icon/todo-control-icon';
import { isTodoDone, toggleTodoCompletion } from '../todo-page/todo-page';

@Component({
    selector: 'app-todo-detail-page',
    standalone: true,
    imports: [DatePipe, TodoControlIconComponent],
    templateUrl: './todo-detail-page.html',
    styleUrl: './todo-detail-page.css',
})
export class TodoDetailPageComponent {
    private readonly route = inject(ActivatedRoute);
    protected readonly router = inject(Router);
    private readonly todoService = inject(TodoService);
    private routeLoadSequence = 0;
    protected readonly todo = signal<TodoItem | null>(null);
    protected readonly steps = signal<TodoStep[]>([]);
    protected readonly isSaving = signal(false);
    protected readonly note = signal('');
    protected readonly stepDraft = signal('');
    protected readonly editingStepId = signal<string | null>(null);
    protected readonly stepEditDraft = signal('');
    protected readonly deletingStepId = signal<string | null>(null);

    constructor() {
        this.route.paramMap.subscribe(async (params) => {
            const loadSequence = ++this.routeLoadSequence;
            const id = params.get('id');
            if (!id) {
                this.router.navigateByUrl('/todo');
                return;
            }

            const todos = await this.todoService.getTodos();
            if (loadSequence !== this.routeLoadSequence) return;

            const item = todos.find((todo) => todo.id === id) ?? null;
            const steps = item ? await this.todoService.getTodoSteps(item.id) : [];
            if (loadSequence !== this.routeLoadSequence) return;

            this.todo.set(item);
            this.note.set(item?.note ?? '');
            this.steps.set(steps);
            this.stepDraft.set('');
            this.editingStepId.set(null);
            this.stepEditDraft.set('');
            this.deletingStepId.set(null);
        });
    }

    protected readonly isComplete = computed(() => !!this.todo()?.completedAt);
    protected readonly completedStepCount = computed(() => this.steps().filter((step) => step.completed).length);

    protected isTodoDone(todo: Pick<TodoItem, 'completedAt'> | null): boolean {
        return !!todo && isTodoDone(todo);
    }

    protected updateTitle(value: string): void {
        const current = this.todo();
        if (!current) return;
        this.todo.set({ ...current, title: value });
    }

    protected updateNote(value: string): void {
        this.note.set(value);
        const current = this.todo();
        if (!current) return;
        this.todo.set({ ...current, note: value.trim() ? value : null });
    }

    protected updateStepDraft(value: string): void {
        this.stepDraft.set(value);
    }

    protected async addStep(input: HTMLInputElement): Promise<void> {
        const current = this.todo();
        const title = this.stepDraft().trim();
        if (!current || !title) return;

        const step = await this.todoService.addTodoStep(current.id, title);
        if (!step || this.todo()?.id !== current.id) return;

        this.steps.update((steps) => [...steps, step]);
        this.stepDraft.set('');
        input.blur();
    }

    protected async toggleStep(id: string): Promise<void> {
        const updatedStep = await this.todoService.toggleTodoStep(id);
        if (!updatedStep) return;

        this.steps.update((steps) => steps.map((step) => step.id === id ? updatedStep : step));
    }

    protected async save(): Promise<void> {
        const current = this.todo();
        if (!current) return;

        const trimmedTitle = current.title.trim();
        if (!trimmedTitle) return;

        this.isSaving.set(true);
        const saved = { ...current, note: this.note().trim() ? this.note().trim() : null, title: trimmedTitle };
        this.todo.set(saved);
        await this.todoService.updateTodo(saved);
        this.isSaving.set(false);
        await this.router.navigateByUrl('/todo');
    }

    protected async toggleComplete(): Promise<void> {
        const current = this.todo();
        if (!current) return;

        const updated = toggleTodoCompletion(current, !current.completedAt);
        this.todo.set(updated);
        await this.todoService.updateTodo(updated);
    }

    protected async toggleFavorite(): Promise<void> {
        const current = this.todo();
        if (!current || current.completedAt) return;

        const updated = { ...current, favorite: !current.favorite };
        this.todo.set(updated);
        await this.todoService.updateTodo(updated);
    }

    protected async removeTodo(): Promise<void> {
        const current = this.todo();
        if (!current) return;

        await this.todoService.deleteTodo(current.id);
        await this.router.navigateByUrl('/todo');
    }

    protected startEditingStep(step: TodoStep): void {
        this.deletingStepId.set(null);
        this.editingStepId.set(step.id);
        this.stepEditDraft.set(step.title);
    }

    protected updateStepEditDraft(value: string): void {
        this.stepEditDraft.set(value);
    }

    protected cancelEditingStep(): void {
        this.editingStepId.set(null);
        this.stepEditDraft.set('');
    }

    protected async saveStepTitle(id: string): Promise<void> {
        const title = this.stepEditDraft().trim();
        if (!title) return;

        const updatedStep = await this.todoService.updateTodoStepTitle(id, title);
        if (!updatedStep) return;

        this.steps.update((steps) => steps.map((step) => step.id === id ? updatedStep : step));
        this.cancelEditingStep();
    }

    protected handleStepEditKeydown(event: KeyboardEvent, id: string): void {
        if (event.key === 'Enter') {
            event.preventDefault();
            void this.saveStepTitle(id);
        } else if (event.key === 'Escape') {
            event.preventDefault();
            this.cancelEditingStep();
        }
    }

    protected startDeletingStep(id: string): void {
        this.editingStepId.set(null);
        this.stepEditDraft.set('');
        this.deletingStepId.set(id);
    }

    protected cancelDeletingStep(): void {
        this.deletingStepId.set(null);
    }

    protected async confirmDeletingStep(id: string): Promise<void> {
        const remainingSteps = await this.todoService.deleteTodoStep(id);
        this.steps.set(remainingSteps);
        this.deletingStepId.set(null);
    }
}
