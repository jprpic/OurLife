import { DatePipe } from '@angular/common';
import { afterNextRender, Component, computed, ElementRef, inject, Injector, signal, viewChild } from '@angular/core';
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
    private readonly injector = inject(Injector);
    protected readonly router = inject(Router);
    private readonly todoService = inject(TodoService);
    private routeLoadSequence = 0;
    protected readonly todo = signal<TodoItem | null>(null);
    protected readonly steps = signal<TodoStep[]>([]);
    protected readonly isSaving = signal(false);
    protected readonly note = signal('');
    protected readonly stepDraft = signal('');
    protected readonly confirmingTodoDeletion = signal(false);
    protected readonly editingStepId = signal<string | null>(null);
    protected readonly stepEditDraft = signal('');
    private readonly stepEditInput = viewChild<ElementRef<HTMLInputElement>>('stepEditInput');
    protected readonly keyboardPickedUpStepId = signal<string | null>(null);
    protected readonly reorderAnnouncement = signal('');
    protected readonly pointerDraggedStepId = signal<string | null>(null);
    private activePointerId: number | null = null;
    private keyboardReorderSnapshot: TodoStep[] | null = null;

    constructor() {
        this.route.paramMap.subscribe(async (params) => {
            const loadSequence = ++this.routeLoadSequence;
            const id = params.get('id');
            if (!id) {
                this.router.navigateByUrl('/todo', { replaceUrl: true });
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
            this.confirmingTodoDeletion.set(false);
            this.stepDraft.set('');
            this.editingStepId.set(null);
            this.stepEditDraft.set('');
            this.keyboardPickedUpStepId.set(null);
            this.reorderAnnouncement.set('');
            this.pointerDraggedStepId.set(null);
            this.activePointerId = null;
            this.keyboardReorderSnapshot = null;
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
        await this.router.navigateByUrl('/todo', { replaceUrl: true });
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

        if (!this.confirmingTodoDeletion()) {
            this.confirmingTodoDeletion.set(true);
            return;
        }

        await this.todoService.deleteTodo(current.id);
        await this.router.navigateByUrl('/todo', { replaceUrl: true });
    }

    protected cancelRemovingTodo(): void {
        this.confirmingTodoDeletion.set(false);
    }

    protected startEditingStep(step: TodoStep): void {
        this.editingStepId.set(step.id);
        this.stepEditDraft.set(step.title);
        afterNextRender(() => this.stepEditInput()?.nativeElement.focus(), { injector: this.injector });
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

    protected async deleteStep(id: string): Promise<void> {
        const remainingSteps = await this.todoService.deleteTodoStep(id);
        this.steps.set(remainingSteps);
    }

    protected startPointerReorder(event: PointerEvent, id: string): void {
        if (event.pointerType === 'mouse' && event.button !== 0) return;

        event.preventDefault();
        this.pointerDraggedStepId.set(id);
        this.activePointerId = event.pointerId;
        (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    }

    protected async finishPointerReorder(event: PointerEvent): Promise<void> {
        if (event.pointerId !== this.activePointerId) return;

        const draggedId = this.pointerDraggedStepId();
        const targetRow = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.step-row');
        const targetId = targetRow?.dataset['stepId'];
        this.endPointerReorder();

        if (draggedId && targetId && draggedId !== targetId) {
            await this.moveStep(draggedId, targetId);
        }
    }

    protected handleReorderKeydown(event: KeyboardEvent, id: string): void {
        if (event.key === ' ') {
            event.preventDefault();
            if (this.keyboardPickedUpStepId() === id) {
                void this.dropKeyboardReorder(id);
            } else {
                this.pickUpStep(id);
            }
        } else if (this.keyboardPickedUpStepId() === id) {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                this.moveStepPreview(id, event.key === 'ArrowUp' ? -1 : 1);
            } else if (event.key === 'Escape') {
                event.preventDefault();
                this.cancelKeyboardReorder();
            }
        }
    }

    private pickUpStep(id: string): void {
        this.keyboardReorderSnapshot = [...this.steps()];
        this.keyboardPickedUpStepId.set(id);
        const step = this.steps().find((item) => item.id === id);
        if (step) {
            const position = this.steps().findIndex((item) => item.id === id) + 1;
            this.reorderAnnouncement.set(`${step.title} picked up, position ${position} of ${this.steps().length}`);
        }
    }

    private moveStepPreview(id: string, offset: number): void {
        const steps = [...this.steps()];
        const from = steps.findIndex((step) => step.id === id);
        const to = Math.max(0, Math.min(steps.length - 1, from + offset));
        if (from === to) return;

        const [step] = steps.splice(from, 1);
        steps.splice(to, 0, step);
        this.steps.set(steps);
        this.reorderAnnouncement.set(`${step.title} moved to position ${to + 1} of ${steps.length}`);
    }

    private async dropKeyboardReorder(id: string): Promise<void> {
        const step = this.steps().find((item) => item.id === id);
        this.keyboardPickedUpStepId.set(null);
        this.keyboardReorderSnapshot = null;
        await this.persistStepOrder();
        if (step) {
            const position = this.steps().findIndex((item) => item.id === id) + 1;
            this.reorderAnnouncement.set(`${step.title} moved to position ${position} of ${this.steps().length}`);
        }
    }

    private cancelKeyboardReorder(): void {
        if (this.keyboardReorderSnapshot) {
            this.steps.set(this.keyboardReorderSnapshot);
        }
        this.keyboardPickedUpStepId.set(null);
        this.keyboardReorderSnapshot = null;
        this.reorderAnnouncement.set('Reordering cancelled');
    }

    private async moveStep(draggedId: string, targetId: string): Promise<void> {
        const steps = [...this.steps()];
        const from = steps.findIndex((step) => step.id === draggedId);
        const to = steps.findIndex((step) => step.id === targetId);
        if (from < 0 || to < 0) return;

        const [step] = steps.splice(from, 1);
        steps.splice(to, 0, step);
        this.steps.set(steps);
        await this.persistStepOrder();
        this.reorderAnnouncement.set(`${step.title} moved to position ${to + 1} of ${steps.length}`);
    }

    private async persistStepOrder(): Promise<void> {
        const current = this.todo();
        if (!current) return;
        const reordered = await this.todoService.reorderTodoSteps(current.id, this.steps().map((step) => step.id));
        if (reordered.length > 0) {
            this.steps.set(reordered);
        }
    }

    protected endPointerReorder(event?: PointerEvent): void {
        if (event && event.pointerId !== this.activePointerId) return;
        this.pointerDraggedStepId.set(null);
        this.activePointerId = null;
    }
}
