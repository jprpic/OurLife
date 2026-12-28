import '@angular/compiler';
import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, ParamMap, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TodoItem } from '../../models/todo.model';
import { TodoStep } from '../../models/todo-step.model';
import { CompletionCelebrationService } from '../../services/completion-celebration.service';
import { HouseholdContextService } from '../../services/household-context.service';
import { TodoService } from '../../services/todo.service';
import { TodoDetailPageComponent } from './todo-detail-page';

describe('TodoDetailPageComponent step checklist', () => {
    let fixture: ComponentFixture<TodoDetailPageComponent>;
    let routeParams: BehaviorSubject<ParamMap>;
    let router: { navigateByUrl: ReturnType<typeof vi.fn> };
    let syncVersion: WritableSignal<number>;
    let celebration: { play: ReturnType<typeof vi.fn> };
    let service: {
        getTodos: ReturnType<typeof vi.fn>;
        getTodoSteps: ReturnType<typeof vi.fn>;
        addTodoStep: ReturnType<typeof vi.fn>;
        toggleTodoStep: ReturnType<typeof vi.fn>;
        updateTodoStepTitle: ReturnType<typeof vi.fn>;
        deleteTodoStep: ReturnType<typeof vi.fn>;
        reorderTodoSteps: ReturnType<typeof vi.fn>;
        updateTodo: ReturnType<typeof vi.fn>;
        deleteTodo: ReturnType<typeof vi.fn>;
        syncVersion: WritableSignal<number>;
    };

    const todo: TodoItem = {
        id: 'todo-1',
        title: 'Meal prep',
        note: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        completedAt: null,
        dueDate: null,
        favorite: false,
    };

    const firstStep: TodoStep = {
        id: 'step-1',
        todoId: todo.id,
        title: 'Prepare ingredients',
        completed: false,
        position: 0,
    };

    const secondStep: TodoStep = {
        id: 'step-2',
        todoId: todo.id,
        title: 'Chop vegetables',
        completed: false,
        position: 1,
    };

    const secondTodo: TodoItem = {
        ...todo,
        id: 'todo-2',
        title: 'Second todo',
    };

    beforeEach(async () => {
        routeParams = new BehaviorSubject(convertToParamMap({ id: todo.id }));
        router = { navigateByUrl: vi.fn() };
        syncVersion = signal(0);
        celebration = { play: vi.fn() };
        service = {
            getTodos: vi.fn().mockResolvedValue({ source: 'personal', items: [todo] }),
            getTodoSteps: vi.fn().mockResolvedValue({ source: 'personal', items: [firstStep] }),
            addTodoStep: vi.fn(),
            toggleTodoStep: vi.fn(),
            updateTodoStepTitle: vi.fn(),
            deleteTodoStep: vi.fn(),
            reorderTodoSteps: vi.fn().mockResolvedValue([firstStep]),
            updateTodo: vi.fn().mockResolvedValue([todo]),
            deleteTodo: vi.fn().mockResolvedValue([]),
            syncVersion,
        };

        await TestBed.configureTestingModule({
            imports: [TodoDetailPageComponent],
            providers: [
                { provide: ActivatedRoute, useValue: { paramMap: routeParams, snapshot: { queryParamMap: convertToParamMap({}) } } },
                { provide: Router, useValue: router },
                { provide: TodoService, useValue: service },
                { provide: CompletionCelebrationService, useValue: celebration },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        await vi.waitFor(() => expect(fixture.nativeElement.textContent).toContain('Prepare ingredients'));
        fixture.detectChanges();
    });

    it('loads ordered steps and shows progress only when steps exist', () => {
        expect(service.getTodoSteps).toHaveBeenCalledWith(todo.id);
        expect(fixture.nativeElement.textContent).toContain('Prepare ingredients');
        expect(fixture.nativeElement.textContent).toContain('0 / 1 complete');
    });

    it('renders an enabled favorite star on an active todo and toggles it on', async () => {
        const star = fixture.nativeElement.querySelector('.favorite-toggle') as HTMLButtonElement;
        expect(star).not.toBeNull();
        expect(star.disabled).toBe(false);
        expect(star.getAttribute('aria-pressed')).toBe('false');

        star.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.updateTodo).toHaveBeenCalledWith(expect.objectContaining({ favorite: true }));
        const toggled = fixture.nativeElement.querySelector('.favorite-toggle') as HTMLButtonElement;
        expect(toggled.getAttribute('aria-pressed')).toBe('true');
    });

    it('does not show progress when the todo has no steps', async () => {
        service.getTodoSteps.mockResolvedValue({ source: 'personal', items: [] });
        fixture.destroy();
        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await vi.waitFor(() => expect(service.getTodoSteps).toHaveBeenCalledTimes(2));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(0);
        expect(fixture.nativeElement.querySelector('.steps-progress')).toBeNull();
    });

    it('asks before removing a todo with steps and cancellation preserves it', () => {
        const removeButton = fixture.nativeElement.querySelector('.delete-button') as HTMLButtonElement;
        removeButton.click();
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain('also remove 1 step');
        expect(service.deleteTodo).not.toHaveBeenCalled();

        const cancelButton = fixture.nativeElement.querySelector('[aria-label="Cancel removing Meal prep"]') as HTMLButtonElement;
        cancelButton.click();
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('#todo-detail-title')).not.toBeNull();
        expect(fixture.nativeElement.textContent).toContain('Prepare ingredients');
        expect(service.deleteTodo).not.toHaveBeenCalled();
        expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('removes a todo and its steps after inline confirmation', async () => {
        const removeButton = fixture.nativeElement.querySelector('.delete-button') as HTMLButtonElement;
        removeButton.click();
        fixture.detectChanges();

        const confirmButton = fixture.nativeElement.querySelector('[aria-label="Confirm removing Meal prep"]') as HTMLButtonElement;
        confirmButton.click();
        await fixture.whenStable();

        expect(service.deleteTodo).toHaveBeenCalledWith(todo.id);
        expect(router.navigateByUrl).toHaveBeenCalledWith('/todo', { replaceUrl: true });
    });

    it('asks before removing a todo when it has no steps', async () => {
        service.getTodoSteps.mockResolvedValue({ source: 'personal', items: [] });
        fixture.destroy();
        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await vi.waitFor(() => expect(service.getTodoSteps).toHaveBeenCalledTimes(2));
        await fixture.whenStable();
        fixture.detectChanges();

        const removeButton = fixture.nativeElement.querySelector('.delete-button') as HTMLButtonElement;
        removeButton.click();
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain('Remove Meal prep?');
        expect(fixture.nativeElement.textContent).not.toContain('This will also remove');
        expect(service.deleteTodo).not.toHaveBeenCalled();

        const confirmButton = fixture.nativeElement.querySelector('[aria-label="Confirm removing Meal prep"]') as HTMLButtonElement;
        confirmButton.click();
        await fixture.whenStable();

        expect(service.deleteTodo).toHaveBeenCalledWith(todo.id);
        expect(router.navigateByUrl).toHaveBeenCalledWith('/todo', { replaceUrl: true });
    });

    it('ignores a blank submission without changing the checklist', async () => {
        const input = fixture.nativeElement.querySelector('#todo-step-title') as HTMLInputElement;
        input.value = '   ';
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();

        const form = fixture.nativeElement.querySelector('.add-step-form') as HTMLFormElement;
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.addTodoStep).not.toHaveBeenCalled();
        expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(1);
    });

    it('adds and clears a step, then toggles only that step', async () => {
        const addedStep: TodoStep = {
            id: 'step-2',
            todoId: todo.id,
            title: 'Pack lunch',
            completed: false,
            position: 1,
        };
        service.addTodoStep.mockResolvedValue(addedStep);
        service.toggleTodoStep
            .mockResolvedValueOnce({ ...firstStep, completed: true })
            .mockResolvedValueOnce(firstStep);

        const input = fixture.nativeElement.querySelector('#todo-step-title') as HTMLInputElement;
        input.value = 'pack lunch';
        input.dispatchEvent(new Event('input'));
        input.focus();
        fixture.detectChanges();

        const form = fixture.nativeElement.querySelector('.add-step-form') as HTMLFormElement;
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.addTodoStep).toHaveBeenCalledWith(todo.id, 'pack lunch');
        expect(input.value).toBe('');
        expect(document.activeElement).not.toBe(input);
        expect(fixture.nativeElement.textContent).toContain('Pack lunch');
        expect(fixture.nativeElement.textContent).toContain('0 / 2 complete');

        const toggle = fixture.nativeElement.querySelector('[aria-label="Complete Prepare ingredients"]') as HTMLButtonElement;
        toggle.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.toggleTodoStep).toHaveBeenCalledWith(firstStep.id);
        expect(service.updateTodo).not.toHaveBeenCalled();
        expect(fixture.nativeElement.textContent).toContain('1 / 2 complete');
        expect(fixture.nativeElement.querySelector('#todo-detail-title').value).toBe(todo.title);

        const reopen = fixture.nativeElement.querySelector('[aria-label="Reopen Prepare ingredients"]') as HTMLButtonElement;
        reopen.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.toggleTodoStep).toHaveBeenCalledTimes(2);
        expect(service.updateTodo).not.toHaveBeenCalled();
        expect(fixture.nativeElement.textContent).toContain('0 / 2 complete');
    });

    it('keeps step state unchanged when the parent todo is completed', async () => {
        const toggle = fixture.nativeElement.querySelector('[aria-label="Complete Meal prep"]') as HTMLButtonElement;
        toggle.click();
        await fixture.whenStable();
        fixture.detectChanges();

        const reopen = fixture.nativeElement.querySelector('[aria-label="Mark Meal prep active"]') as HTMLButtonElement;
        reopen.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.updateTodo).toHaveBeenCalledTimes(2);
        expect(service.toggleTodoStep).not.toHaveBeenCalled();
        expect(fixture.nativeElement.textContent).toContain('Prepare ingredients');
        expect(fixture.nativeElement.textContent).toContain('0 / 1 complete');
    });

    it('does not let an older route load replace the current todo and steps', async () => {
        let finishFirstLoad!: (result: { source: 'personal'; items: TodoItem[] }) => void;
        service.getTodos.mockImplementationOnce(() => new Promise((resolve) => {
            finishFirstLoad = resolve;
        }));
        service.getTodos.mockResolvedValue({ source: 'personal', items: [todo, secondTodo] });
        service.getTodoSteps.mockImplementation(async (todoId: string) => todoId === todo.id
            ? { source: 'personal', items: [firstStep] }
            : { source: 'personal', items: [] });

        routeParams.next(convertToParamMap({ id: todo.id }));
        await vi.waitFor(() => expect(service.getTodos).toHaveBeenCalledTimes(2));
        routeParams.next(convertToParamMap({ id: secondTodo.id }));
        await vi.waitFor(() => expect((fixture.nativeElement.querySelector('#todo-detail-title') as HTMLInputElement).value).toBe(secondTodo.title));

        finishFirstLoad({ source: 'personal', items: [todo, secondTodo] });
        await new Promise((resolve) => setTimeout(resolve, 0));
        fixture.detectChanges();

        expect((fixture.nativeElement.querySelector('#todo-detail-title') as HTMLInputElement).value).toBe(secondTodo.title);
        expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(0);
        expect(fixture.nativeElement.querySelector('.steps-progress')).toBeNull();
    });

    it('does not apply an older step load after navigating to another todo', async () => {
        let finishFirstStepLoad!: (result: { source: 'personal'; items: TodoStep[] }) => void;
        service.getTodos.mockResolvedValue({ source: 'personal', items: [todo, secondTodo] });
        service.getTodoSteps
            .mockImplementationOnce(() => new Promise((resolve) => {
                finishFirstStepLoad = resolve;
            }))
            .mockResolvedValue({ source: 'personal', items: [] });

        routeParams.next(convertToParamMap({ id: todo.id }));
        await vi.waitFor(() => expect(service.getTodoSteps).toHaveBeenCalledTimes(2));
        routeParams.next(convertToParamMap({ id: secondTodo.id }));
        await vi.waitFor(() => expect((fixture.nativeElement.querySelector('#todo-detail-title') as HTMLInputElement).value).toBe(secondTodo.title));

        finishFirstStepLoad({ source: 'personal', items: [firstStep] });
        await new Promise((resolve) => setTimeout(resolve, 0));
        fixture.detectChanges();

        expect((fixture.nativeElement.querySelector('#todo-detail-title') as HTMLInputElement).value).toBe(secondTodo.title);
        expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(0);
        expect(fixture.nativeElement.querySelector('.steps-progress')).toBeNull();
    });

    it('edits a step inline and saves only through an explicit valid Save', async () => {
        service.updateTodoStepTitle.mockResolvedValue({ ...firstStep, title: 'Chop vegetables' });

        const title = fixture.nativeElement.querySelector('.step-title') as HTMLButtonElement;
        title.click();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const editInput = fixture.nativeElement.querySelector('.step-edit-input') as HTMLInputElement;
        expect(document.activeElement).toBe(editInput);
        editInput.value = '   ';
        editInput.dispatchEvent(new Event('input'));
        fixture.detectChanges();

        const save = fixture.nativeElement.querySelector('[aria-label="Save step title"]') as HTMLButtonElement;
        expect(save.disabled).toBe(true);

        editInput.value = 'chop vegetables';
        editInput.dispatchEvent(new Event('input'));
        fixture.detectChanges();

        expect(save.disabled).toBe(false);
        save.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.updateTodoStepTitle).toHaveBeenCalledWith(firstStep.id, 'chop vegetables');
        expect(fixture.nativeElement.textContent).toContain('Chop vegetables');

        const editedTitle = fixture.nativeElement.querySelector('.step-title') as HTMLButtonElement;
        editedTitle.click();
        fixture.detectChanges();
        const cancelInput = fixture.nativeElement.querySelector('.step-edit-input') as HTMLInputElement;
        cancelInput.value = 'Unsaved change';
        cancelInput.dispatchEvent(new Event('input'));
        fixture.detectChanges();

        const cancel = fixture.nativeElement.querySelector('[aria-label="Cancel step title edit"]') as HTMLButtonElement;
        cancel.click();
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain('Chop vegetables');
        expect(fixture.nativeElement.querySelector('.step-edit-input')).toBeNull();
    });

    it('saves a step title with Keyboard Done and deletes the step immediately', async () => {
        service.updateTodoStepTitle.mockResolvedValue({ ...firstStep, title: 'Prepare tools' });

        const title = fixture.nativeElement.querySelector('.step-title') as HTMLButtonElement;
        title.click();
        fixture.detectChanges();

        const editInput = fixture.nativeElement.querySelector('.step-edit-input') as HTMLInputElement;
        editInput.value = 'prepare tools';
        editInput.dispatchEvent(new Event('input'));
        editInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.updateTodoStepTitle).toHaveBeenCalledWith(firstStep.id, 'prepare tools');

        service.deleteTodoStep.mockResolvedValue([]);
        const deleteButton = fixture.nativeElement.querySelector('[aria-label="Delete Prepare tools"]') as HTMLButtonElement;
        deleteButton.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.deleteTodoStep).toHaveBeenCalledWith(firstStep.id);
        expect(fixture.nativeElement.textContent).not.toContain('Prepare tools');
    });

    it('reorders steps vertically and horizontally', async () => {
        service.getTodoSteps.mockResolvedValue({ source: 'personal', items: [firstStep, secondStep] });
        fixture.destroy();
        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        await vi.waitFor(() => expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(2));

        service.reorderTodoSteps.mockResolvedValue([
            { ...secondStep, position: 0 },
            { ...firstStep, position: 1 },
        ]);

        const handle = fixture.nativeElement.querySelector('[aria-label="Reorder Prepare ingredients"]') as HTMLButtonElement;
        expect(handle).not.toBeNull();
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        fixture.detectChanges();
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        fixture.detectChanges();
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();
        await vi.waitFor(() => expect(fixture.nativeElement.textContent).toContain('Chop vegetables'));

        expect(service.reorderTodoSteps).toHaveBeenCalledWith(todo.id, [secondStep.id, firstStep.id]);
        expect(fixture.nativeElement.querySelectorAll('.step-row')[0].textContent).toContain('Chop vegetables');
        expect(fixture.nativeElement.textContent).toContain('Prepare ingredients moved to position 2 of 2');
    });

    it('shows the insertion line and reorders before the target step', async () => {
        service.getTodoSteps.mockResolvedValue({ source: 'personal', items: [firstStep, secondStep] });
        service.reorderTodoSteps.mockResolvedValue([
            { ...secondStep, position: 0 },
            { ...firstStep, position: 1 },
        ]);
        fixture.destroy();
        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await vi.waitFor(() => expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(2));

        const secondHandle = fixture.nativeElement.querySelector('[aria-label="Reorder Chop vegetables"]') as HTMLButtonElement;
        const firstStepRow = fixture.nativeElement.querySelectorAll('.step-row')[0] as HTMLElement;
        setBounds(firstStepRow.parentElement as HTMLElement, { left: 0, top: 80, width: 400, height: 320 });
        setBounds(firstStepRow, { left: 0, top: 100, width: 400, height: 54 });

        const touchStart = createTouchEvent('touchstart', 1, 30, 50);
        secondHandle.dispatchEvent(touchStart);
        expect(touchStart.defaultPrevented).toBe(false);
        await new Promise((resolve) => setTimeout(resolve, 420));
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('[data-reorder-id="step-2"]')?.classList.contains('pointer-dragging'))
            .toBe(true);
        expect(document.querySelector('.reorder-preview')?.textContent).toContain('Chop vegetables');

        const touchMove = createTouchEvent('touchmove', 1, 150, 110);
        secondHandle.dispatchEvent(touchMove);
        expect(touchMove.defaultPrevented).toBe(true);
        fixture.detectChanges();
        expect(firstStepRow.classList.contains('drop-before')).toBe(true);

        secondHandle.dispatchEvent(createTouchEvent('touchend', 1, 150, 110));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.reorderTodoSteps).toHaveBeenCalledWith(todo.id, [secondStep.id, firstStep.id]);
        expect(fixture.nativeElement.querySelectorAll('.step-row')[0].textContent).toContain('Chop vegetables');
    });

    it('does not shift an earlier step after the target when dropping before it', async () => {
        service.getTodoSteps.mockResolvedValue({ source: 'personal', items: [firstStep, secondStep] });
        service.reorderTodoSteps.mockResolvedValue([
            { ...firstStep, position: 0 },
            { ...secondStep, position: 1 },
        ]);
        fixture.destroy();
        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await vi.waitFor(() => expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(2));

        const firstHandle = fixture.nativeElement.querySelector('[aria-label="Reorder Prepare ingredients"]') as HTMLButtonElement;
        const secondStepRow = fixture.nativeElement.querySelectorAll('.step-row')[1] as HTMLElement;
        setBounds(secondStepRow.parentElement as HTMLElement, { left: 0, top: 80, width: 400, height: 320 });
        setBounds(secondStepRow, { left: 0, top: 100, width: 400, height: 54 });

        firstHandle.dispatchEvent(createPointerEvent('pointerdown', {
            button: 0,
            clientX: 30,
            clientY: 50,
            pointerId: 2,
        }));
        firstHandle.dispatchEvent(createPointerEvent('pointermove', {
            clientX: 150,
            clientY: 110,
            pointerId: 2,
        }));
        fixture.detectChanges();
        expect(secondStepRow.classList.contains('drop-before')).toBe(true);

        firstHandle.dispatchEvent(createPointerEvent('pointerup', {
            clientX: 150,
            clientY: 110,
            pointerId: 2,
        }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.reorderTodoSteps).not.toHaveBeenCalled();
        expect(fixture.nativeElement.querySelectorAll('.step-row')[0].textContent).toContain('Prepare ingredients');
    });

    it('shows and drops after the target step', async () => {
        service.getTodoSteps.mockResolvedValue({ source: 'personal', items: [firstStep, secondStep] });
        service.reorderTodoSteps.mockResolvedValue([
            { ...secondStep, position: 0 },
            { ...firstStep, position: 1 },
        ]);
        fixture.destroy();
        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await vi.waitFor(() => expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(2));

        const firstHandle = fixture.nativeElement.querySelector('[aria-label="Reorder Prepare ingredients"]') as HTMLButtonElement;
        const secondStepRow = fixture.nativeElement.querySelectorAll('.step-row')[1] as HTMLElement;
        setBounds(secondStepRow.parentElement as HTMLElement, { left: 0, top: 80, width: 400, height: 320 });
        setBounds(secondStepRow, { left: 0, top: 100, width: 400, height: 54 });

        firstHandle.dispatchEvent(createPointerEvent('pointerdown', {
            button: 0,
            clientX: 30,
            clientY: 50,
            pointerId: 3,
        }));
        firstHandle.dispatchEvent(createPointerEvent('pointermove', {
            clientX: 150,
            clientY: 145,
            pointerId: 3,
        }));
        fixture.detectChanges();
        expect(secondStepRow.classList.contains('drop-after')).toBe(true);

        firstHandle.dispatchEvent(createPointerEvent('pointerup', {
            clientX: 150,
            clientY: 145,
            pointerId: 3,
        }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.reorderTodoSteps).toHaveBeenCalledWith(todo.id, [secondStep.id, firstStep.id]);
        expect(fixture.nativeElement.querySelectorAll('.step-row')[0].textContent).toContain('Chop vegetables');
    });

    it('reorders steps with the keyboard', async () => {
        service.getTodoSteps.mockResolvedValue({ source: 'personal', items: [firstStep, secondStep] });
        fixture.destroy();
        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        await vi.waitFor(() => expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(2));

        service.reorderTodoSteps.mockResolvedValue([
            { ...secondStep, position: 0 },
            { ...firstStep, position: 1 },
        ]);

        const handle = fixture.nativeElement.querySelector('[aria-label="Reorder Prepare ingredients"]') as HTMLButtonElement;
        expect(handle).not.toBeNull();
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        fixture.detectChanges();
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        fixture.detectChanges();
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();
        await vi.waitFor(() => expect(fixture.nativeElement.textContent).toContain('Chop vegetables'));

        expect(service.reorderTodoSteps).toHaveBeenCalledWith(todo.id, [secondStep.id, firstStep.id]);
        expect(fixture.nativeElement.querySelectorAll('.step-row')[0].textContent).toContain('Chop vegetables');
        expect(fixture.nativeElement.textContent).toContain('Prepare ingredients moved to position 2 of 2');
    });

    it('deletes a step immediately and updates progress without deleting the parent', async () => {
        service.deleteTodoStep.mockResolvedValue([]);

        const deleteButton = fixture.nativeElement.querySelector('[aria-label="Delete Prepare ingredients"]') as HTMLButtonElement;
        deleteButton.click();
        await vi.waitFor(() => expect(service.deleteTodoStep).toHaveBeenCalledWith(firstStep.id));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.deleteTodo).not.toHaveBeenCalled();
        expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(0);
        expect(fixture.nativeElement.querySelector('.steps-progress')).toBeNull();
    });

    it('cancels keyboard reordering and restores the original step order', async () => {
        service.getTodoSteps.mockResolvedValue({ source: 'personal', items: [firstStep, secondStep] });
        fixture.destroy();
        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await vi.waitFor(() => expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(2));

        const handle = fixture.nativeElement.querySelector('[aria-label="Reorder Prepare ingredients"]') as HTMLButtonElement;
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        fixture.detectChanges();
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelectorAll('.step-row')[0].textContent).toContain('Chop vegetables');

        handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        fixture.detectChanges();

        expect(service.reorderTodoSteps).not.toHaveBeenCalled();
        expect(fixture.nativeElement.querySelectorAll('.step-row')[0].textContent).toContain('Prepare ingredients');
        expect(fixture.nativeElement.textContent).toContain('Reordering cancelled');
    });

    it('shows sync detail for the todo and its steps without a field-adjacent badge', async () => {
        service.getTodos.mockResolvedValue({
            source: 'local',
            items: [{ ...todo, syncStatus: 'failed', pendingFields: ['title', 'note'] }],
        });
        service.getTodoSteps.mockResolvedValue({
            source: 'local',
            items: [{ ...firstStep, syncStatus: 'failed', pendingFields: ['title'] }],
        });

        syncVersion.set(1);
        TestBed.tick();
        await fixture.whenStable();
        fixture.detectChanges();

        const detailBlocks = fixture.nativeElement.querySelectorAll('.sync-detail') as NodeListOf<HTMLElement>;
        expect(detailBlocks.length).toBe(2);
        expect(fixture.nativeElement.textContent).toContain('Pending: Title, Description');
        expect(fixture.nativeElement.textContent).toContain('Pending: Title');
        expect(fixture.nativeElement.querySelector('.sync-marker')).toBeNull();
        expect(fixture.nativeElement.querySelector('#todo-detail-title + .sync-status')).toBeNull();
    });

    it('clears the sync detail after acknowledgment while keeping title and note drafts', async () => {
        service.getTodos.mockResolvedValue({
            source: 'local',
            items: [{ ...todo, syncStatus: 'failed', pendingFields: ['title'] }],
        });
        syncVersion.set(1);
        TestBed.tick();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.sync-detail')).not.toBeNull();

        const titleInput = fixture.nativeElement.querySelector('#todo-detail-title') as HTMLInputElement;
        titleInput.value = 'Meal prep draft';
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));
        const noteInput = fixture.nativeElement.querySelector('#todo-note') as HTMLTextAreaElement;
        noteInput.value = 'Draft note';
        noteInput.dispatchEvent(new Event('input', { bubbles: true }));
        fixture.detectChanges();

        service.getTodos.mockResolvedValue({ source: 'local', items: [{ ...todo, syncStatus: 'synced' }] });
        syncVersion.set(2);
        TestBed.tick();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.sync-detail')).toBeNull();
        expect((fixture.nativeElement.querySelector('#todo-detail-title') as HTMLInputElement).value).toBe('Meal prep draft');
        expect((fixture.nativeElement.querySelector('#todo-note') as HTMLTextAreaElement).value).toBe('Draft note');
    });

    it('renders no sync feedback for Personal items', () => {
        expect(fixture.nativeElement.querySelector('.sync-detail')).toBeNull();
        expect(fixture.nativeElement.querySelector('.sync-marker')).toBeNull();
    });

    it('plays once only after completing an active todo resolves', async () => {
        let resolveUpdate!: (todos: TodoItem[]) => void;
        service.updateTodo.mockImplementation(() => new Promise((resolve) => {
            resolveUpdate = resolve;
        }));

        const toggle = fixture.nativeElement.querySelector('.checkbox-row .todo-toggle') as HTMLButtonElement;
        toggle.click();
        await Promise.resolve();
        fixture.detectChanges();

        expect(celebration.play).not.toHaveBeenCalled();

        resolveUpdate([{ ...todo, completedAt: new Date().toISOString() }]);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(celebration.play).toHaveBeenCalledTimes(1);
    });

    it('plays no confetti when the completion write fails', async () => {
        service.updateTodo.mockRejectedValue(new Error('write failed'));

        const toggle = fixture.nativeElement.querySelector('.checkbox-row .todo-toggle') as HTMLButtonElement;
        toggle.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(celebration.play).not.toHaveBeenCalled();
    });

    it('plays no confetti when completing a step', async () => {
        service.toggleTodoStep.mockResolvedValue({ ...firstStep, completed: true });

        const stepToggle = fixture.nativeElement.querySelector('.step-toggle') as HTMLButtonElement;
        stepToggle.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.toggleTodoStep).toHaveBeenCalledWith(firstStep.id);
        expect(celebration.play).not.toHaveBeenCalled();
    });
});

describe('TodoDetailPageComponent live completion window', () => {
    let fixture: ComponentFixture<TodoDetailPageComponent> | null = null;

    afterEach(() => {
        fixture?.destroy();
        fixture = null;
        vi.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('plays no confetti when reopening a completed todo', async () => {
        const now = Date.parse('2026-12-15T12:00:00.000Z');
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(now);

        const completedTodo: TodoItem = {
            id: 'todo-1',
            title: 'Finished task',
            note: null,
            createdAt: '2026-12-15T11:00:00.000Z',
            completedAt: new Date(now - 2_000).toISOString(),
            dueDate: null,
            favorite: false,
        };
        const routeParams = new BehaviorSubject(convertToParamMap({ id: completedTodo.id }));
        const celebration = { play: vi.fn() };
        const service = {
            getTodos: vi.fn().mockResolvedValue({ source: 'personal', items: [completedTodo] }),
            getTodoSteps: vi.fn().mockResolvedValue({ source: 'personal', items: [] }),
            updateTodo: vi.fn().mockResolvedValue([{ ...completedTodo, completedAt: null }]),
            deleteTodo: vi.fn(),
            addTodoStep: vi.fn(),
            toggleTodoStep: vi.fn(),
            updateTodoStepTitle: vi.fn(),
            deleteTodoStep: vi.fn(),
            reorderTodoSteps: vi.fn(),
            syncVersion: signal(0),
        };

        await TestBed.configureTestingModule({
            imports: [TodoDetailPageComponent],
            providers: [
                { provide: ActivatedRoute, useValue: { paramMap: routeParams, snapshot: { queryParamMap: convertToParamMap({}) } } },
                { provide: Router, useValue: { navigateByUrl: vi.fn() } },
                { provide: TodoService, useValue: service },
                { provide: CompletionCelebrationService, useValue: celebration },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await vi.waitFor(() => expect(fixture!.nativeElement.querySelector('#todo-detail-title')).not.toBeNull());
        fixture.detectChanges();

        const reopen = fixture.nativeElement.querySelector('.checkbox-row .todo-toggle') as HTMLButtonElement;
        reopen.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.updateTodo).toHaveBeenCalledTimes(1);
        expect(celebration.play).not.toHaveBeenCalled();
    });

    it('hides the favorite star when the one-second clock crosses ten seconds after completion', async () => {
        const now = Date.parse('2026-12-15T12:00:00.000Z');
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(now);

        const completedTodo: TodoItem = {
            id: 'todo-1',
            title: 'Nearly done',
            note: null,
            createdAt: '2026-12-15T11:00:00.000Z',
            completedAt: new Date(now - 9_000).toISOString(),
            dueDate: null,
            favorite: true,
        };
        const routeParams = new BehaviorSubject(convertToParamMap({ id: completedTodo.id }));
        const service = {
            getTodos: vi.fn().mockResolvedValue({ source: 'personal', items: [completedTodo] }),
            getTodoSteps: vi.fn().mockResolvedValue({ source: 'personal', items: [] }),
            updateTodo: vi.fn(),
            deleteTodo: vi.fn(),
            addTodoStep: vi.fn(),
            toggleTodoStep: vi.fn(),
            updateTodoStepTitle: vi.fn(),
            deleteTodoStep: vi.fn(),
            reorderTodoSteps: vi.fn(),
            syncVersion: signal(0),
        };

        await TestBed.configureTestingModule({
            imports: [TodoDetailPageComponent],
            providers: [
                { provide: ActivatedRoute, useValue: { paramMap: routeParams, snapshot: { queryParamMap: convertToParamMap({}) } } },
                { provide: Router, useValue: { navigateByUrl: vi.fn() } },
                { provide: TodoService, useValue: service },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await vi.waitFor(() => expect(fixture!.nativeElement.querySelector('#todo-detail-title')).not.toBeNull());
        fixture.detectChanges();

        const favoriteStar = fixture.nativeElement.querySelector('.favorite-toggle') as HTMLButtonElement | null;
        expect(favoriteStar).not.toBeNull();
        expect(favoriteStar!.disabled).toBe(true);

        vi.advanceTimersByTime(1_000);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.favorite-toggle')).toBeNull();
    });
});

describe('TodoDetailPageComponent due date', () => {
    let fixture: ComponentFixture<TodoDetailPageComponent> | null = null;
    let updateTodo: ReturnType<typeof vi.fn>;
    let router: { navigateByUrl: ReturnType<typeof vi.fn> };
    let service: {
        getTodos: ReturnType<typeof vi.fn>;
        getTodoSteps: ReturnType<typeof vi.fn>;
        addTodoStep: ReturnType<typeof vi.fn>;
        toggleTodoStep: ReturnType<typeof vi.fn>;
        updateTodoStepTitle: ReturnType<typeof vi.fn>;
        deleteTodoStep: ReturnType<typeof vi.fn>;
        reorderTodoSteps: ReturnType<typeof vi.fn>;
        updateTodo: ReturnType<typeof vi.fn>;
        deleteTodo: ReturnType<typeof vi.fn>;
        syncVersion: WritableSignal<number>;
    };

    async function setup(options: { todo?: Partial<TodoItem> } = {}): Promise<void> {
        const item: TodoItem = {
            id: 'todo-1',
            title: 'Meal prep',
            note: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            completedAt: null,
            dueDate: null,
            favorite: false,
            ...options.todo,
        };
        const routeParams = new BehaviorSubject(convertToParamMap({ id: item.id }));
        router = { navigateByUrl: vi.fn().mockResolvedValue(true) };
        updateTodo = vi.fn().mockImplementation(async (saved: TodoItem) => [saved]);
        service = {
            getTodos: vi.fn().mockResolvedValue({ source: 'personal', items: [item] }),
            getTodoSteps: vi.fn().mockResolvedValue({ source: 'personal', items: [] }),
            addTodoStep: vi.fn(),
            toggleTodoStep: vi.fn(),
            updateTodoStepTitle: vi.fn(),
            deleteTodoStep: vi.fn(),
            reorderTodoSteps: vi.fn().mockResolvedValue([]),
            updateTodo,
            deleteTodo: vi.fn(),
            syncVersion: signal(0),
        };

        await TestBed.configureTestingModule({
            imports: [TodoDetailPageComponent],
            providers: [
                { provide: ActivatedRoute, useValue: { paramMap: routeParams, snapshot: { queryParamMap: convertToParamMap({}) } } },
                { provide: Router, useValue: router },
                { provide: TodoService, useValue: service },
                { provide: CompletionCelebrationService, useValue: { play: vi.fn() } },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        await vi.waitFor(() => expect(fixture!.nativeElement.querySelector('#todo-detail-title')).not.toBeNull());
        fixture.detectChanges();
    }

    function dueDateInput(): HTMLInputElement {
        return fixture!.nativeElement.querySelector('#todo-due-date') as HTMLInputElement;
    }

    function setDueDate(value: string): void {
        const input = dueDateInput();
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        fixture!.detectChanges();
    }

    async function save(): Promise<void> {
        const button = fixture!.nativeElement.querySelector('.save-button') as HTMLButtonElement;
        button.click();
        await fixture!.whenStable();
        fixture!.detectChanges();
    }

    afterEach(() => {
        fixture?.destroy();
        fixture = null;
        vi.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('saves a due date through Save changes', async () => {
        await setup();

        setDueDate('2026-12-31');
        await save();

        expect(updateTodo).toHaveBeenCalledTimes(1);
        expect(updateTodo).toHaveBeenCalledWith(expect.objectContaining({
            id: 'todo-1',
            title: 'Meal prep',
            note: null,
            dueDate: '2026-12-31',
        }));
        expect(router.navigateByUrl).toHaveBeenCalledWith('/todo', { replaceUrl: true });
    });

    it('clears a due date by emptying the input and saves null', async () => {
        await setup({ todo: { dueDate: '2026-12-31' } });
        expect(dueDateInput().value).toBe('2026-12-31');

        setDueDate('');
        expect(fixture!.nativeElement.querySelector('.due-date-clear')).toBeNull();
        await save();

        expect(updateTodo).toHaveBeenCalledWith(expect.objectContaining({ dueDate: null }));
    });

    it('clears a due date with the Clear button', async () => {
        await setup({ todo: { dueDate: '2026-12-31' } });

        const clearButton = fixture!.nativeElement.querySelector('.due-date-clear') as HTMLButtonElement;
        expect(clearButton).not.toBeNull();
        clearButton.click();
        fixture!.detectChanges();

        expect(dueDateInput().value).toBe('');
        expect(fixture!.nativeElement.querySelector('.due-date-clear')).toBeNull();
        expect(updateTodo).not.toHaveBeenCalled();

        await save();
        expect(updateTodo).toHaveBeenCalledWith(expect.objectContaining({ dueDate: null }));
    });

    it('keeps the stored due date when saving only title or note edits', async () => {
        await setup({ todo: { dueDate: '2026-12-31' } });

        const titleInput = fixture!.nativeElement.querySelector('#todo-detail-title') as HTMLInputElement;
        titleInput.value = 'Meal prep updated';
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));
        fixture!.detectChanges();
        await save();

        expect(updateTodo).toHaveBeenCalledWith(expect.objectContaining({
            title: 'Meal prep updated',
            dueDate: '2026-12-31',
        }));
    });

    it('does not persist an unsaved due-date draft through completion or favorite', async () => {
        await setup({ todo: { dueDate: '2026-12-31' } });

        setDueDate('2027-01-01');
        const star = fixture!.nativeElement.querySelector('.favorite-toggle') as HTMLButtonElement;
        star.click();
        await fixture!.whenStable();
        fixture!.detectChanges();
        expect(updateTodo).toHaveBeenLastCalledWith(expect.objectContaining({
            favorite: true,
            dueDate: '2026-12-31',
        }));

        updateTodo.mockClear();
        const toggle = fixture!.nativeElement.querySelector('.checkbox-row .todo-toggle') as HTMLButtonElement;
        toggle.click();
        await fixture!.whenStable();
        fixture!.detectChanges();
        expect(updateTodo).toHaveBeenLastCalledWith(expect.objectContaining({
            dueDate: '2026-12-31',
        }));
    });

    it('binds the native date input to YYYY-MM-DD', async () => {
        await setup({ todo: { dueDate: '2026-03-05' } });

        const input = dueDateInput();
        expect(input.type).toBe('date');
        expect(input.value).toBe('2026-03-05');
        expect(input.disabled).toBe(false);
        expect(fixture!.nativeElement.querySelector('.due-date-text')).toBeNull();
    });

    it('renders an empty date input with no Overdue pill or Clear button when no due date is set', async () => {
        await setup();

        expect(dueDateInput().value).toBe('');
        expect(fixture!.nativeElement.querySelector('.due-date-clear')).toBeNull();
        expect(fixture!.nativeElement.querySelector('.due-date-overdue')).toBeNull();
        expect(dueDateInput().classList.contains('overdue')).toBe(false);
    });

    it('marks overdue due dates with distinct styling and leaves today or future dates normal', async () => {
        const now = new Date(2026, 11, 15, 12, 0, 0).getTime();
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(now);
        await setup({ todo: { dueDate: '2026-12-14' } });

        expect(dueDateInput().classList.contains('overdue')).toBe(true);
        expect(fixture!.nativeElement.querySelector('.due-date-overdue')?.textContent).toContain('Overdue');

        setDueDate('2026-12-15');
        expect(dueDateInput().classList.contains('overdue')).toBe(false);
        expect(fixture!.nativeElement.querySelector('.due-date-overdue')).toBeNull();

        setDueDate('2026-12-16');
        expect(dueDateInput().classList.contains('overdue')).toBe(false);
        expect(fixture!.nativeElement.querySelector('.due-date-overdue')).toBeNull();
    });

    it('keeps the due-date field editable on a completed todo and saves a new date', async () => {
        await setup({
            todo: {
                completedAt: '2026-01-02T00:00:00.000Z',
                favorite: true,
                dueDate: '2026-12-31',
            },
        });

        const input = dueDateInput();
        expect(input).not.toBeNull();
        expect(input.disabled).toBe(false);

        setDueDate('2027-02-01');
        await save();

        expect(updateTodo).toHaveBeenCalledWith(expect.objectContaining({
            completedAt: '2026-01-02T00:00:00.000Z',
            dueDate: '2027-02-01',
        }));
    });
});

describe('TodoDetailPageComponent back navigation', () => {
    let fixture: ComponentFixture<TodoDetailPageComponent> | null = null;
    let router: { navigateByUrl: ReturnType<typeof vi.fn> };
    let service: {
        getTodos: ReturnType<typeof vi.fn>;
        getTodoSteps: ReturnType<typeof vi.fn>;
        addTodoStep: ReturnType<typeof vi.fn>;
        toggleTodoStep: ReturnType<typeof vi.fn>;
        updateTodoStepTitle: ReturnType<typeof vi.fn>;
        deleteTodoStep: ReturnType<typeof vi.fn>;
        reorderTodoSteps: ReturnType<typeof vi.fn>;
        updateTodo: ReturnType<typeof vi.fn>;
        deleteTodo: ReturnType<typeof vi.fn>;
        syncVersion: WritableSignal<number>;
    };

    async function setup(queryParams: Record<string, string> = {}): Promise<void> {
        const item: TodoItem = {
            id: 'todo-1',
            title: 'Meal prep',
            note: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            completedAt: null,
            dueDate: '2026-12-15',
            favorite: false,
        };
        const routeParams = new BehaviorSubject(convertToParamMap({ id: item.id }));
        router = { navigateByUrl: vi.fn().mockResolvedValue(true) };
        service = {
            getTodos: vi.fn().mockResolvedValue({ source: 'personal', items: [item] }),
            getTodoSteps: vi.fn().mockResolvedValue({ source: 'personal', items: [] }),
            addTodoStep: vi.fn(),
            toggleTodoStep: vi.fn(),
            updateTodoStepTitle: vi.fn(),
            deleteTodoStep: vi.fn(),
            reorderTodoSteps: vi.fn().mockResolvedValue([]),
            updateTodo: vi.fn().mockImplementation(async (saved: TodoItem) => [saved]),
            deleteTodo: vi.fn(),
            syncVersion: signal(0),
        };

        await TestBed.configureTestingModule({
            imports: [TodoDetailPageComponent],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        paramMap: routeParams,
                        snapshot: { queryParamMap: convertToParamMap(queryParams) },
                    },
                },
                { provide: Router, useValue: router },
                { provide: TodoService, useValue: service },
                { provide: CompletionCelebrationService, useValue: { play: vi.fn() } },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        await vi.waitFor(() => expect(fixture!.nativeElement.querySelector('#todo-detail-title')).not.toBeNull());
        fixture.detectChanges();
    }

    function clickBack(): void {
        const button = fixture!.nativeElement.querySelector('.back-button') as HTMLButtonElement;
        button.click();
        fixture!.detectChanges();
    }

    afterEach(() => {
        fixture?.destroy();
        fixture = null;
        TestBed.resetTestingModule();
    });

    it('returns to /calendar with the carried date using history replacement', async () => {
        await setup({ from: 'calendar', date: '2026-12-15' });

        clickBack();

        expect(router.navigateByUrl).toHaveBeenCalledWith('/calendar?date=2026-12-15', { replaceUrl: true });
    });

    it('returns to /todo when no query parameters are present', async () => {
        await setup();

        clickBack();

        expect(router.navigateByUrl).toHaveBeenCalledWith('/todo', { replaceUrl: true });
    });

    it('returns to /todo when a date is present without a calendar origin', async () => {
        await setup({ date: '2026-12-15' });

        clickBack();

        expect(router.navigateByUrl).toHaveBeenCalledWith('/todo', { replaceUrl: true });
    });

    it('returns to /todo for a non-calendar origin with a date', async () => {
        await setup({ from: 'todo', date: '2026-12-15' });

        clickBack();

        expect(router.navigateByUrl).toHaveBeenCalledWith('/todo', { replaceUrl: true });
    });

    it('returns to /calendar without a date when the calendar date is missing', async () => {
        await setup({ from: 'calendar' });

        clickBack();

        expect(router.navigateByUrl).toHaveBeenCalledWith('/calendar', { replaceUrl: true });
    });

    it('returns to /calendar without a date when the calendar date is impossible', async () => {
        await setup({ from: 'calendar', date: '2026-02-31' });

        clickBack();

        expect(router.navigateByUrl).toHaveBeenCalledWith('/calendar', { replaceUrl: true });
    });

    it('returns to /calendar without a date when the calendar date is malformed', async () => {
        await setup({ from: 'calendar', date: 'not-a-date' });

        clickBack();

        expect(router.navigateByUrl).toHaveBeenCalledWith('/calendar', { replaceUrl: true });
    });

    it('still returns to /todo on Save when opened from the calendar', async () => {
        await setup({ from: 'calendar', date: '2026-12-15' });

        const saveButton = fixture!.nativeElement.querySelector('.save-button') as HTMLButtonElement;
        saveButton.click();
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(service.updateTodo).toHaveBeenCalledTimes(1);
        expect(router.navigateByUrl).toHaveBeenCalledWith('/todo', { replaceUrl: true });
    });
});

describe('TodoDetailPageComponent load state', () => {
    let fixture: ComponentFixture<TodoDetailPageComponent> | null = null;

    afterEach(() => {
        fixture?.destroy();
        fixture = null;
        TestBed.resetTestingModule();
    });

    async function setup(
        getTodos: ReturnType<typeof vi.fn>,
        initialParams: Record<string, string> = { id: 'todo-1' },
    ): Promise<{ router: { navigateByUrl: ReturnType<typeof vi.fn> } }> {
        const routeParams = new BehaviorSubject(convertToParamMap(initialParams));
        const router = { navigateByUrl: vi.fn() };
        await TestBed.configureTestingModule({
            imports: [TodoDetailPageComponent],
            providers: [
                { provide: ActivatedRoute, useValue: { paramMap: routeParams, snapshot: { queryParamMap: convertToParamMap({}) } } },
                { provide: Router, useValue: router },
                {
                    provide: TodoService,
                    useValue: {
                        getTodos,
                        getTodoSteps: vi.fn().mockResolvedValue({ source: 'personal', items: [] }),
                        addTodoStep: vi.fn(),
                        toggleTodoStep: vi.fn(),
                        updateTodoStepTitle: vi.fn(),
                        deleteTodoStep: vi.fn(),
                        reorderTodoSteps: vi.fn(),
                        updateTodo: vi.fn(),
                        deleteTodo: vi.fn(),
                        syncVersion: signal(0),
                    },
                },
                { provide: CompletionCelebrationService, useValue: { play: vi.fn() } },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        return { router };
    }

    it('shows a loading state instead of Todo not found while the todo read is pending', async () => {
        let resolveTodos!: (value: { source: string; items: TodoItem[] }) => void;
        const getTodos = vi.fn(() => new Promise((resolve) => {
            resolveTodos = resolve;
        }));

        await setup(getTodos);

        expect(fixture!.nativeElement.textContent).toContain('Loading task');
        expect(fixture!.nativeElement.textContent).not.toContain('Todo not found');

        resolveTodos({
            source: 'personal',
            items: [{
                id: 'todo-1',
                title: 'Meal prep',
                note: null,
                createdAt: '2026-01-01T00:00:00.000Z',
                completedAt: null,
                dueDate: null,
                favorite: false,
            }],
        });
        await vi.waitFor(() => expect(fixture!.nativeElement.querySelector('#todo-detail-title')).not.toBeNull());
        fixture!.detectChanges();

        expect((fixture!.nativeElement.querySelector('#todo-detail-title') as HTMLTextAreaElement).value).toBe('Meal prep');
        expect(fixture!.nativeElement.textContent).not.toContain('Loading task');
        expect(fixture!.nativeElement.textContent).not.toContain('Todo not found');
    });

    it('shows Todo not found only after the todo read resolves without the todo', async () => {
        await setup(vi.fn().mockResolvedValue({ source: 'personal', items: [] }));
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(fixture!.nativeElement.textContent).toContain('Todo not found');
        expect(fixture!.nativeElement.textContent).not.toContain('Loading task');
    });

    it('shows the error message and a retryable failure state when the todo read fails', async () => {
        const getTodos = vi.fn()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce({
                source: 'personal',
                items: [{
                    id: 'todo-1',
                    title: 'Meal prep',
                    note: null,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    completedAt: null,
                    dueDate: null,
                    favorite: false,
                }],
            });

        await setup(getTodos);
        await vi.waitFor(() =>
            expect(fixture!.nativeElement.querySelector('.todo-load-failure')).not.toBeNull());
        fixture!.detectChanges();

        expect(fixture!.nativeElement.querySelector('.todo-error')?.textContent)
            .toContain('Could not connect to Household data.');
        const failure = fixture!.nativeElement.querySelector('.todo-load-failure') as HTMLElement;
        expect(failure.textContent).toContain('Could not load this task.');
        expect(fixture!.nativeElement.textContent).not.toContain('Todo not found');
        expect(fixture!.nativeElement.textContent).not.toContain('Loading task');

        (failure.querySelector('.retry-load-button') as HTMLButtonElement).click();
        await vi.waitFor(() =>
            expect(fixture!.nativeElement.querySelector('#todo-detail-title')).not.toBeNull());
        fixture!.detectChanges();

        expect((fixture!.nativeElement.querySelector('#todo-detail-title') as HTMLTextAreaElement).value).toBe('Meal prep');
        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();
        expect(fixture!.nativeElement.querySelector('.todo-load-failure')).toBeNull();
        expect(getTodos).toHaveBeenCalledTimes(2);
    });

    it('does not leave a loading state when the route has no todo id', async () => {
        const getTodos = vi.fn().mockResolvedValue({ source: 'personal', items: [] });

        const { router } = await setup(getTodos, {});
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(router.navigateByUrl).toHaveBeenCalledWith('/todo', { replaceUrl: true });
        expect(getTodos).not.toHaveBeenCalled();
        expect(fixture!.nativeElement.textContent).not.toContain('Loading task');
    });
});

describe('TodoDetailPageComponent refresh', () => {
    let fixture: ComponentFixture<TodoDetailPageComponent> | null = null;
    let refreshVersion: WritableSignal<number>;

    const todo: TodoItem = {
        id: 'todo-1',
        title: 'Meal prep',
        note: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        completedAt: null,
        dueDate: null,
        favorite: false,
    };

    const firstStep: TodoStep = {
        id: 'step-1',
        todoId: todo.id,
        title: 'Prepare ingredients',
        completed: false,
        position: 0,
    };

    const secondStep: TodoStep = {
        id: 'step-2',
        todoId: todo.id,
        title: 'Chop vegetables',
        completed: false,
        position: 1,
    };

    const thirdStep: TodoStep = {
        id: 'step-3',
        todoId: todo.id,
        title: 'Serve',
        completed: false,
        position: 2,
    };

    afterEach(() => {
        fixture?.destroy();
        fixture = null;
        vi.useRealTimers();
        TestBed.resetTestingModule();
    });

    async function setup(options: {
        item?: TodoItem;
        steps?: TodoStep[];
    } = {}) {
        refreshVersion = signal(0);
        const item = options.item ?? todo;
        const routeParams = new BehaviorSubject(convertToParamMap({ id: item.id }));
        const router = { navigateByUrl: vi.fn().mockResolvedValue(true) };
        const service = {
            getTodos: vi.fn().mockResolvedValue({ source: 'local', items: [item] }),
            getTodoSteps: vi.fn().mockResolvedValue({ source: 'local', items: options.steps ?? [firstStep, secondStep] }),
            addTodoStep: vi.fn(),
            toggleTodoStep: vi.fn(),
            updateTodoStepTitle: vi.fn(),
            deleteTodoStep: vi.fn(),
            reorderTodoSteps: vi.fn(),
            updateTodo: vi.fn().mockResolvedValue([item]),
            deleteTodo: vi.fn().mockResolvedValue([]),
            syncVersion: signal(0),
        };

        await TestBed.configureTestingModule({
            imports: [TodoDetailPageComponent],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: { paramMap: routeParams, snapshot: { queryParamMap: convertToParamMap({}) } },
                },
                { provide: Router, useValue: router },
                { provide: TodoService, useValue: service },
                { provide: CompletionCelebrationService, useValue: { play: vi.fn() } },
                {
                    provide: HouseholdContextService,
                    useValue: { activeContext: signal({ kind: 'personal' }), refreshVersion },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        await vi.waitFor(() => expect(fixture!.nativeElement.querySelector('#todo-detail-title')).not.toBeNull());
        fixture.detectChanges();
        return { service, router };
    }

    function titleInput(): HTMLTextAreaElement {
        return fixture!.nativeElement.querySelector('#todo-detail-title') as HTMLTextAreaElement;
    }

    function noteInput(): HTMLTextAreaElement {
        return fixture!.nativeElement.querySelector('#todo-note') as HTMLTextAreaElement;
    }

    function dueDateInput(): HTMLInputElement {
        return fixture!.nativeElement.querySelector('#todo-due-date') as HTMLInputElement;
    }

    function stepRow(stepId: string): HTMLElement | null {
        return fixture!.nativeElement.querySelector(`.step-row[data-step-id="${stepId}"]`) as HTMLElement | null;
    }

    function stepTitles(): string[] {
        return Array.from(
            fixture!.nativeElement.querySelectorAll('.step-title') as NodeListOf<HTMLElement>,
        ).map((element) => element.textContent?.trim() ?? '');
    }

    function setInput(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
        element.value = value;
        element.dispatchEvent(new Event('input', { bubbles: true }));
        fixture!.detectChanges();
    }

    async function applyRefresh(
        service: { getTodos: ReturnType<typeof vi.fn>; getTodoSteps: ReturnType<typeof vi.fn> },
        items: TodoItem[],
        steps: TodoStep[],
    ): Promise<void> {
        service.getTodos.mockResolvedValue({ source: 'local', items });
        service.getTodoSteps.mockResolvedValue({ source: 'local', items: steps });
        refreshVersion.update((version) => version + 1);
        TestBed.tick();
        await fixture!.whenStable();
        await vi.waitFor(() =>
            expect(fixture!.nativeElement.querySelectorAll('.step-row')).toHaveLength(steps.length));
        fixture!.detectChanges();
    }

    it('renders refreshed todo fields and steps in place without a loading state', async () => {
        const { service, router } = await setup({ steps: [firstStep, secondStep, thirdStep] });
        expect(titleInput().value).toBe('Meal prep');
        expect(stepTitles()).toEqual(['Prepare ingredients', 'Chop vegetables', 'Serve']);

        let resolveTodos!: (value: { source: string; items: TodoItem[] }) => void;
        service.getTodos.mockReturnValueOnce(new Promise((resolve) => {
            resolveTodos = resolve;
        }));
        const freshTodo: TodoItem = {
            ...todo,
            title: 'Renamed meal',
            note: 'Fresh note',
            dueDate: '2027-01-15',
            completedAt: '2026-01-02T00:00:00.000Z',
            favorite: true,
        };
        const freshSteps: TodoStep[] = [
            { ...thirdStep, title: 'Serve hot', completed: true, position: 0 },
            { ...firstStep, title: 'Prepared ingredients', position: 1 },
            { id: 'step-4', todoId: todo.id, title: 'New step', completed: false, position: 2 },
        ];
        service.getTodoSteps.mockResolvedValue({ source: 'local', items: freshSteps });
        refreshVersion.update((version) => version + 1);
        TestBed.tick();
        fixture!.detectChanges();

        expect(fixture!.nativeElement.textContent).not.toContain('Loading task');
        expect(stepTitles()).toEqual(['Prepare ingredients', 'Chop vegetables', 'Serve']);

        resolveTodos({ source: 'local', items: [freshTodo] });
        await fixture!.whenStable();
        await vi.waitFor(() =>
            expect(fixture!.nativeElement.querySelectorAll('.step-row')).toHaveLength(3));
        fixture!.detectChanges();

        expect(router.navigateByUrl).not.toHaveBeenCalled();
        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();
        expect(titleInput().value).toBe('Renamed meal');
        expect(noteInput().value).toBe('Fresh note');
        expect(dueDateInput().value).toBe('2027-01-15');
        expect(fixture!.nativeElement.querySelector('.checkbox-row .todo-toggle')?.getAttribute('aria-pressed'))
            .toBe('true');
        expect(stepTitles()).toEqual(['Serve hot', 'Prepared ingredients', 'New step']);
        expect(stepRow('step-2')).toBeNull();
        expect(stepRow('step-3')?.querySelector('.step-toggle')?.getAttribute('aria-pressed')).toBe('true');
        expect(fixture!.nativeElement.textContent).not.toContain('Loading task');
        expect(fixture!.nativeElement.textContent).not.toContain('Todo not found');
    });

    it('preserves title, note, due-date, add-step, and step-edit drafts during a refresh', async () => {
        const { service } = await setup({
            item: { ...todo, dueDate: '2026-12-31' },
            steps: [firstStep, secondStep],
        });
        setInput(titleInput(), 'Meal prep draft');
        setInput(noteInput(), 'Draft note');
        setInput(dueDateInput(), '2027-02-02');
        (stepRow('step-1')?.querySelector('.step-title') as HTMLButtonElement).click();
        fixture!.detectChanges();
        const stepEditInput = fixture!.nativeElement.querySelector('.step-edit-input') as HTMLInputElement;
        expect(stepEditInput.value).toBe('Prepare ingredients');
        setInput(stepEditInput, 'Step draft');
        const addStepInput = fixture!.nativeElement.querySelector('#todo-step-title') as HTMLInputElement;
        setInput(addStepInput, 'Later step');

        await applyRefresh(
            service,
            [{ ...todo, title: 'Server title', note: 'Server note', dueDate: '2027-01-01' }],
            [
                { ...firstStep, title: 'Server step rename' },
                { ...secondStep, title: 'Chop finely', completed: true },
                { id: 'step-4', todoId: todo.id, title: 'Remote added', completed: false, position: 2 },
            ],
        );

        expect(titleInput().value).toBe('Meal prep draft');
        expect(noteInput().value).toBe('Draft note');
        expect(dueDateInput().value).toBe('2027-02-02');
        expect((fixture!.nativeElement.querySelector('.step-edit-input') as HTMLInputElement).value).toBe('Step draft');
        expect((fixture!.nativeElement.querySelector('#todo-step-title') as HTMLInputElement).value).toBe('Later step');
        expect(stepRow('step-2')?.textContent).toContain('Chop finely');
        expect(stepRow('step-2')?.querySelector('.step-toggle')?.getAttribute('aria-pressed')).toBe('true');
        expect(stepRow('step-4')?.textContent).toContain('Remote added');
        expect(fixture!.nativeElement.textContent).not.toContain('Loading task');
    });

    it('shows Todo not found when a refresh removes the viewed todo', async () => {
        const { service } = await setup();

        await applyRefresh(service, [], []);

        expect(fixture!.nativeElement.textContent).toContain('Todo not found');
        expect(fixture!.nativeElement.textContent).not.toContain('Loading task');
        expect(fixture!.nativeElement.querySelector('#todo-detail-title')).toBeNull();
    });

    it('keeps the visible fields, steps, and drafts when a refresh fails', async () => {
        const { service } = await setup({ steps: [firstStep] });
        setInput(titleInput(), 'Draft title');

        service.getTodos.mockRejectedValue(new Error('offline'));
        refreshVersion.update((version) => version + 1);
        TestBed.tick();
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();
        expect(fixture!.nativeElement.textContent).not.toContain('Loading task');
        expect(fixture!.nativeElement.textContent).not.toContain('Todo not found');
        expect(titleInput().value).toBe('Draft title');
        expect(stepTitles()).toEqual(['Prepare ingredients']);
    });
});

function createPointerEvent(type: string, properties: Record<string, string | number>): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    for (const [property, value] of Object.entries(properties)) {
        Object.defineProperty(event, property, { value });
    }
    return event;
}

function createTouchEvent(type: string, identifier: number, clientX: number, clientY: number): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const touch = { identifier, clientX, clientY };
    Object.defineProperty(event, 'changedTouches', { value: [touch] });
    Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [touch] });
    return event;
}

function setBounds(element: HTMLElement, bounds: { left: number; top: number; width: number; height: number }): void {
    Object.defineProperty(element, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
            ...bounds,
            right: bounds.left + bounds.width,
            bottom: bounds.top + bounds.height,
        }),
    });
}