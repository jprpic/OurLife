import { DatePipe } from '@angular/common';
import { afterNextRender, afterRenderEffect, Component, computed, DestroyRef, effect, ElementRef, inject, Injector, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { interval } from 'rxjs';

import { PointerReorderDirective } from '../../directives/pointer-reorder.directive';
import { TodoItem } from '../../models/todo.model';
import { TodoStep } from '../../models/todo-step.model';
import { CompletionCelebrationService } from '../../services/completion-celebration.service';
import { HouseholdContextService } from '../../services/household-context.service';
import { StartupLoadingService } from '../../services/startup-loading.service';
import { TodoService, TodoWriteError } from '../../services/todo.service';
import { ReorderDrop, reorderItemByOffset, reorderItemRelativeTo } from '../../utils/reorder.utils';
import { mergeSyncState } from '../../utils/sync-feedback.utils';
import { isValidCalendarDate } from '../../utils/todo-calendar.utils';
import { isTodoDone, toggleTodoCompletion } from '../../utils/todo-completion.utils';
import { isTodoDueDateOverdue } from '../../utils/todo-due-date.utils';
import { SyncStatusComponent } from '../sync-status/sync-status';
import { TodoControlIconComponent } from '../todo-control-icon/todo-control-icon';

@Component({
    selector: 'app-todo-detail-page',
    standalone: true,
    imports: [DatePipe, SyncStatusComponent, TodoControlIconComponent, PointerReorderDirective],
    templateUrl: './todo-detail-page.html',
    styleUrl: './todo-detail-page.css',
    host: {
        '(window:resize)': 'autosizeTitle()',
    },
})
export class TodoDetailPageComponent {
    private readonly route = inject(ActivatedRoute);
    private readonly injector = inject(Injector);
    private readonly destroyRef = inject(DestroyRef);
    protected readonly router = inject(Router);
    private readonly todoService = inject(TodoService);
    private readonly celebration = inject(CompletionCelebrationService);
    private readonly context = inject(HouseholdContextService);
    private readonly startupLoading = inject(StartupLoadingService);
    private routeLoadSequence = 0;
    protected readonly todo = signal<TodoItem | null>(null);
    protected readonly loadingTodo = signal(true);
    protected readonly loadFailed = signal(false);
    protected readonly steps = signal<TodoStep[]>([]);
    protected readonly error = signal<string | null>(null);
    protected readonly now = signal(Date.now());
    private routeId: string | null = null;
    protected readonly isSaving = signal(false);
    protected readonly note = signal('');
    protected readonly dueDateDraft = signal<string | null>(null);
    protected readonly stepDraft = signal('');
    protected readonly confirmingTodoDeletion = signal(false);
    protected readonly editingStepId = signal<string | null>(null);
    protected readonly stepEditDraft = signal('');
    private readonly stepEditInput = viewChild<ElementRef<HTMLInputElement>>('stepEditInput');
    private readonly titleInput = viewChild<ElementRef<HTMLTextAreaElement>>('titleInput');
    protected readonly keyboardPickedUpStepId = signal<string | null>(null);
    protected readonly reorderAnnouncement = signal('');
    private keyboardReorderSnapshot: TodoStep[] | null = null;
    private loadedContextKey: string | null = null;
    private titleDraftDirty = false;
    private noteDraftDirty = false;
    private dueDateDraftDirty = false;
    private localWriteRevision = 0;

    constructor() {
        effect(() => this.startupLoading.report(this.loadingTodo()));
        this.route.paramMap.subscribe(async (params) => {
            const loadSequence = ++this.routeLoadSequence;
            const id = params.get('id');
            if (!id) {
                this.routeId = null;
                this.loadingTodo.set(false);
                this.loadFailed.set(false);
                this.router.navigateByUrl('/todo', { replaceUrl: true });
                return;
            }
            this.routeId = id;
            this.loadedContextKey = this.contextKey();
            await this.loadTodo(id, loadSequence);
        });
        effect(() => {
            const contextKey = this.contextKey();
            if (this.loadedContextKey === contextKey) return;
            const id = this.routeId;
            if (!id) return;
            this.loadedContextKey = contextKey;
            void this.loadTodo(id, ++this.routeLoadSequence);
        });
        effect(() => {
            const version = this.todoService.syncVersion();
            if (version === 0) return;
            void this.refreshSyncState();
        });
        effect(() => {
            const version = this.context.refreshVersion();
            if (version === 0) return;
            untracked(() => void this.reloadTodoAfterRefresh());
        });
        afterRenderEffect(() => {
            this.todo()?.title;
            this.autosizeTitle();
        });
        interval(1_000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.now.set(Date.now()));
    }

    protected readonly isComplete = computed(() => !!this.todo()?.completedAt);
    protected readonly completedStepCount = computed(() => this.steps().filter((step) => step.completed).length);
    protected readonly dueDateOverdue = computed(() => isTodoDueDateOverdue(this.dueDateDraft(), this.now()));

    protected isTodoDone(todo: Pick<TodoItem, 'completedAt'> | null): boolean {
        return !!todo && isTodoDone(todo, this.now());
    }

    protected updateTitle(value: string): void {
        const current = this.todo();
        if (!current) return;
        this.titleDraftDirty = true;
        this.todo.set({ ...current, title: value });
    }

    protected updateNote(value: string): void {
        this.note.set(value);
        const current = this.todo();
        if (!current) return;
        this.noteDraftDirty = true;
        this.todo.set({ ...current, note: value.trim() ? value : null });
    }

    protected updateDueDate(value: string): void {
        this.dueDateDraftDirty = true;
        this.dueDateDraft.set(value || null);
    }

    /**
     * Keeps the wrapping title textarea tall enough for its content, so long titles
     * stay readable instead of scrolling inside a single-line field.
     */
    protected autosizeTitle(): void {
        const el = this.titleInput()?.nativeElement;
        if (!el) return;
        el.style.height = 'auto';
        const borderHeight = el.offsetHeight - el.clientHeight;
        el.style.height = `${el.scrollHeight + borderHeight}px`;
    }

    protected clearDueDate(): void {
        this.dueDateDraftDirty = true;
        this.dueDateDraft.set(null);
    }

    private contextKey(): string {
        const active = this.context.activeContext();
        return active.kind === 'household'
            ? `household:${active.id}`
            : 'personal';
    }

    private async loadTodo(id: string, loadSequence: number): Promise<void> {
        this.loadingTodo.set(true);
        this.loadFailed.set(false);
        this.error.set(null);
        try {
            const todoRead = await this.todoService.getTodos();
            const todos = Array.isArray(todoRead) ? todoRead : todoRead.items;
            if (loadSequence !== this.routeLoadSequence) return;
            const item = todos.find((todo) => todo.id === id) ?? null;
            const stepRead = item ? await this.todoService.getTodoSteps(item.id) : null;
            const steps = stepRead
                ? (Array.isArray(stepRead) ? stepRead : stepRead.items)
                : [];
            if (loadSequence !== this.routeLoadSequence) return;
            this.todo.set(item);
            this.note.set(item?.note ?? '');
            this.dueDateDraft.set(item?.dueDate ?? null);
            this.steps.set(steps);
            this.error.set(null);
            this.confirmingTodoDeletion.set(false);
            this.stepDraft.set('');
            this.editingStepId.set(null);
            this.stepEditDraft.set('');
            this.keyboardPickedUpStepId.set(null);
            this.reorderAnnouncement.set('');
            this.keyboardReorderSnapshot = null;
            this.resetDraftFlags();
            this.loadingTodo.set(false);
        } catch (error) {
            if (loadSequence !== this.routeLoadSequence) return;
            this.todo.set(null);
            this.dueDateDraft.set(null);
            this.steps.set([]);
            this.resetDraftFlags();
            this.setError(error);
            this.loadFailed.set(true);
            this.loadingTodo.set(false);
        }
    }

    /**
     * Re-reads todo fields and steps after a refresh pass without showing a loading
     * state. Unsaved title, note, due-date, add-step, and open step-edit drafts stay.
     */
    private async reloadTodoAfterRefresh(): Promise<void> {
        const id = this.routeId;
        if (!id) return;
        const contextKey = this.contextKey();
        const writeRevision = this.localWriteRevision;
        const loadSequence = ++this.routeLoadSequence;
        try {
            const todoRead = await this.todoService.getTodos();
            if (loadSequence !== this.routeLoadSequence) return;
            if (contextKey !== this.contextKey() || this.routeId !== id) return;
            if (writeRevision !== this.localWriteRevision) return;
            const todos = Array.isArray(todoRead) ? todoRead : todoRead.items;
            const freshItem = todos.find((todo) => todo.id === id) ?? null;
            if (!freshItem) {
                this.applyMissingTodo();
                return;
            }
            const stepRead = await this.todoService.getTodoSteps(id);
            if (loadSequence !== this.routeLoadSequence) return;
            if (contextKey !== this.contextKey() || this.routeId !== id) return;
            if (writeRevision !== this.localWriteRevision) return;
            const freshSteps = Array.isArray(stepRead) ? stepRead : stepRead.items;
            this.applyRefreshedTodo(freshItem, freshSteps);
        } catch {
            if (loadSequence !== this.routeLoadSequence) return;
            if (contextKey !== this.contextKey() || this.routeId !== id) return;
            if (writeRevision !== this.localWriteRevision) return;
            // Keep visible fields, steps, and drafts; a pending first read must resolve its loading state.
            if (this.loadingTodo()) void this.loadTodo(id, ++this.routeLoadSequence);
        }
    }

    private applyMissingTodo(): void {
        this.todo.set(null);
        this.note.set('');
        this.dueDateDraft.set(null);
        this.steps.set([]);
        this.error.set(null);
        this.confirmingTodoDeletion.set(false);
        this.stepDraft.set('');
        this.editingStepId.set(null);
        this.stepEditDraft.set('');
        this.keyboardPickedUpStepId.set(null);
        this.keyboardReorderSnapshot = null;
        this.reorderAnnouncement.set('');
        this.resetDraftFlags();
        this.loadFailed.set(false);
        this.loadingTodo.set(false);
    }

    private applyRefreshedTodo(freshItem: TodoItem, freshSteps: TodoStep[]): void {
        const existing = this.todo();
        this.todo.set({
            ...freshItem,
            title: this.titleDraftDirty && existing ? existing.title : freshItem.title,
            note: this.noteDraftDirty && existing
                ? (this.note().trim() ? this.note() : null)
                : freshItem.note,
            dueDate: this.dueDateDraftDirty && existing ? this.dueDateDraft() : freshItem.dueDate,
        });
        if (!this.noteDraftDirty || !existing) {
            this.note.set(freshItem.note ?? '');
        }
        if (!this.dueDateDraftDirty || !existing) {
            this.dueDateDraft.set(freshItem.dueDate ?? null);
        }
        this.steps.set(freshSteps);
        const editingId = this.editingStepId();
        if (editingId && !freshSteps.some((step) => step.id === editingId)) {
            this.editingStepId.set(null);
            this.stepEditDraft.set('');
        }
        const pickedId = this.keyboardPickedUpStepId();
        if (pickedId && !freshSteps.some((step) => step.id === pickedId)) {
            this.keyboardPickedUpStepId.set(null);
            this.keyboardReorderSnapshot = null;
        }
        this.error.set(null);
        this.loadFailed.set(false);
        this.loadingTodo.set(false);
    }

    private resetDraftFlags(): void {
        this.titleDraftDirty = false;
        this.noteDraftDirty = false;
        this.dueDateDraftDirty = false;
    }

    /**
     * Merges only the sync status fields after a settled sync attempt. Titles, notes,
     * step drafts, and ordering stay exactly as the user left them.
     */
    private async refreshSyncState(): Promise<void> {
        const currentTodo = this.todo();
        if (!currentTodo) return;
        const id = currentTodo.id;
        try {
            const [todoRead, stepRead] = await Promise.all([
                this.todoService.getTodos(),
                this.todoService.getTodoSteps(id),
            ]);
            if (this.todo()?.id !== id) return;
            const todos = Array.isArray(todoRead) ? todoRead : todoRead.items;
            const freshTodo = todos.find((todo) => todo.id === id);
            if (freshTodo) {
                this.todo.update((todoState) => todoState && todoState.id === id
                    ? { ...todoState, syncStatus: freshTodo.syncStatus, pendingFields: freshTodo.pendingFields }
                    : todoState);
            }
            const freshSteps = Array.isArray(stepRead) ? stepRead : stepRead.items;
            this.steps.update((steps) => mergeSyncState(steps, freshSteps));
        } catch {
            // Keep the visible items; the next settled sync attempt refreshes the status again.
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

    protected updateStepDraft(value: string): void {
        this.stepDraft.set(value);
    }

    protected async addStep(input: HTMLInputElement): Promise<void> {
        const current = this.todo();
        const title = this.stepDraft().trim();
        if (!current || !title) return;
        try {
            const step = await this.todoService.addTodoStep(current.id, title);
            if (!step || this.todo()?.id !== current.id) return;
            this.steps.update((steps) => [...steps, step]);
            this.localWriteRevision++;
            this.stepDraft.set('');
            this.error.set(null);
            input.blur();
        } catch (error) {
            this.setError(error);
        }
    }

    protected async toggleStep(id: string): Promise<void> {
        try {
            const updatedStep = await this.todoService.toggleTodoStep(id);
            if (!updatedStep) return;
            this.steps.update((steps) => steps.map((step) => step.id === id ? updatedStep : step));
            this.localWriteRevision++;
            this.error.set(null);
        } catch (error) {
            this.setError(error);
        }
    }

    protected async save(): Promise<void> {
        const current = this.todo();
        if (!current) return;

        const trimmedTitle = current.title.trim();
        if (!trimmedTitle) return;

        this.isSaving.set(true);
        const saved = {
            ...current,
            note: this.note().trim() ? this.note().trim() : null,
            title: trimmedTitle,
            dueDate: this.dueDateDraft(),
        };
        try {
            const todos = await this.todoService.updateTodo(saved);
            const confirmed = todos.find((item) => item.id === saved.id) ?? saved;
            this.todo.set(confirmed);
            this.localWriteRevision++;
            this.resetDraftFlags();
            this.error.set(null);
            await this.router.navigateByUrl('/todo', { replaceUrl: true });
        } catch (error) {
            this.todo.set(current);
            this.setError(error);
        } finally {
            this.isSaving.set(false);
        }
    }

    protected async toggleComplete(): Promise<void> {
        const current = this.todo();
        if (!current) return;
        const wasActive = !current.completedAt;
        const updated = toggleTodoCompletion(current, wasActive);
        try {
            await this.todoService.updateTodo(updated);
            this.todo.set(updated);
            this.localWriteRevision++;
            this.error.set(null);
            if (wasActive) this.celebration.play();
        } catch (error) {
            this.todo.set(current);
            this.setError(error);
        }
    }

    protected async toggleFavorite(): Promise<void> {
        const current = this.todo();
        if (!current || current.completedAt) return;
        const updated = { ...current, favorite: !current.favorite };
        try {
            await this.todoService.updateTodo(updated);
            this.todo.set(updated);
            this.localWriteRevision++;
            this.error.set(null);
        } catch (error) {
            this.todo.set(current);
            this.setError(error);
        }
    }

    protected async removeTodo(): Promise<void> {
        const current = this.todo();
        if (!current) return;

        if (!this.confirmingTodoDeletion()) {
            this.confirmingTodoDeletion.set(true);
            return;
        }

        try {
            await this.todoService.deleteTodo(current.id);
            this.error.set(null);
            await this.router.navigateByUrl('/todo', { replaceUrl: true });
        } catch (error) {
            this.confirmingTodoDeletion.set(false);
            this.setError(error);
        }
    }

    protected goBack(): void {
        void this.router.navigateByUrl(this.backDestination(), { replaceUrl: true });
    }

    protected retryLoad(): void {
        const id = this.routeId;
        if (!id) return;
        void this.loadTodo(id, ++this.routeLoadSequence);
    }

    private backDestination(): string {
        const query = this.route.snapshot.queryParamMap;
        if (query.get('from') !== 'calendar') return '/todo';
        const date = query.get('date');
        return isValidCalendarDate(date) ? `/calendar?date=${date}` : '/calendar';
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
        try {
            const updatedStep = await this.todoService.updateTodoStepTitle(id, title);
            if (!updatedStep) return;
            this.steps.update((steps) => steps.map((step) => step.id === id ? updatedStep : step));
            this.localWriteRevision++;
            this.error.set(null);
            this.cancelEditingStep();
        } catch (error) {
            this.setError(error);
        }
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
        try {
            const remainingSteps = await this.todoService.deleteTodoStep(id);
            this.steps.set(remainingSteps);
            this.localWriteRevision++;
            this.error.set(null);
        } catch (error) {
            this.setError(error);
        }
    }

    protected handlePointerReorder(drop: ReorderDrop): void {
        void this.moveStep(drop.draggedId, drop.targetId, drop.position);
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
        const reordered = reorderItemByOffset(steps, (step) => step.id, id, offset);
        const from = steps.findIndex((step) => step.id === id);
        const to = reordered.findIndex((step) => step.id === id);
        if (from < 0 || from === to) return;

        this.steps.set(reordered);
        this.reorderAnnouncement.set(`${reordered[to].title} moved to position ${to + 1} of ${reordered.length}`);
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

    private async moveStep(draggedId: string, targetId: string, position: ReorderDrop['position']): Promise<void> {
        const steps = this.steps();
        const reordered = reorderItemRelativeTo(steps, (step) => step.id, draggedId, targetId, position);
        const from = steps.findIndex((step) => step.id === draggedId);
        const to = reordered.findIndex((step) => step.id === draggedId);
        if (from < 0 || from === to) return;

        this.steps.set(reordered);
        await this.persistStepOrder();
        this.reorderAnnouncement.set(`${reordered[to].title} moved to position ${to + 1} of ${reordered.length}`);
    }

    private async persistStepOrder(): Promise<void> {
        const current = this.todo();
        if (!current) return;
        try {
            const reordered = await this.todoService.reorderTodoSteps(current.id, this.steps().map((step) => step.id));
            if (reordered.length > 0) {
                this.steps.set(reordered);
            }
            this.localWriteRevision++;
            this.error.set(null);
        } catch (error) {
            this.setError(error);
            const snapshot = this.keyboardReorderSnapshot;
            if (snapshot) this.steps.set(snapshot);
            else {
                try {
                    const stepRead = await this.todoService.getTodoSteps(current.id);
                    this.steps.set(Array.isArray(stepRead) ? stepRead : stepRead.items);
                } catch {
                    // Keep the visible write-error state when the read also fails.
                }
            }
            this.localWriteRevision++;
        }
    }

}
