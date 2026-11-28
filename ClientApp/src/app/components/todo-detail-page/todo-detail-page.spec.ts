import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, ParamMap, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TodoItem } from '../../models/todo.model';
import { TodoStep } from '../../models/todo-step.model';
import { TodoService } from '../../services/todo.service';
import { TodoDetailPageComponent } from './todo-detail-page';

describe('TodoDetailPageComponent step checklist', () => {
    let fixture: ComponentFixture<TodoDetailPageComponent>;
    let routeParams: BehaviorSubject<ParamMap>;
    let service: {
        getTodos: ReturnType<typeof vi.fn>;
        getTodoSteps: ReturnType<typeof vi.fn>;
        addTodoStep: ReturnType<typeof vi.fn>;
        toggleTodoStep: ReturnType<typeof vi.fn>;
        updateTodo: ReturnType<typeof vi.fn>;
    };

    const todo: TodoItem = {
        id: 'todo-1',
        title: 'Meal prep',
        note: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        completedAt: null,
        favorite: false,
    };

    const firstStep: TodoStep = {
        id: 'step-1',
        todoId: todo.id,
        title: 'Prepare ingredients',
        completed: false,
        position: 0,
    };

    const secondTodo: TodoItem = {
        ...todo,
        id: 'todo-2',
        title: 'Second todo',
    };

    beforeEach(async () => {
        routeParams = new BehaviorSubject(convertToParamMap({ id: todo.id }));
        service = {
            getTodos: vi.fn().mockResolvedValue([todo]),
            getTodoSteps: vi.fn().mockResolvedValue([firstStep]),
            addTodoStep: vi.fn(),
            toggleTodoStep: vi.fn(),
            updateTodo: vi.fn().mockResolvedValue([todo]),
        };

        await TestBed.configureTestingModule({
            imports: [TodoDetailPageComponent],
            providers: [
                { provide: ActivatedRoute, useValue: { paramMap: routeParams } },
                { provide: Router, useValue: { navigateByUrl: vi.fn() } },
                { provide: TodoService, useValue: service },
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

    it('does not show progress when the todo has no steps', async () => {
        service.getTodoSteps.mockResolvedValue([]);
        fixture.destroy();
        fixture = TestBed.createComponent(TodoDetailPageComponent);
        fixture.detectChanges();
        await vi.waitFor(() => expect(service.getTodoSteps).toHaveBeenCalledTimes(2));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(0);
        expect(fixture.nativeElement.querySelector('.steps-progress')).toBeNull();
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
        let finishFirstLoad!: (todos: TodoItem[]) => void;
        service.getTodos.mockImplementationOnce(() => new Promise((resolve) => {
            finishFirstLoad = resolve;
        }));
        service.getTodos.mockResolvedValue([todo, secondTodo]);
        service.getTodoSteps.mockImplementation(async (todoId: string) => todoId === todo.id ? [firstStep] : []);

        routeParams.next(convertToParamMap({ id: todo.id }));
        await vi.waitFor(() => expect(service.getTodos).toHaveBeenCalledTimes(2));
        routeParams.next(convertToParamMap({ id: secondTodo.id }));
        await vi.waitFor(() => expect((fixture.nativeElement.querySelector('#todo-detail-title') as HTMLInputElement).value).toBe(secondTodo.title));

        finishFirstLoad([todo, secondTodo]);
        await new Promise((resolve) => setTimeout(resolve, 0));
        fixture.detectChanges();

        expect((fixture.nativeElement.querySelector('#todo-detail-title') as HTMLInputElement).value).toBe(secondTodo.title);
        expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(0);
        expect(fixture.nativeElement.querySelector('.steps-progress')).toBeNull();
    });

    it('does not apply an older step load after navigating to another todo', async () => {
        let finishFirstStepLoad!: (steps: TodoStep[]) => void;
        service.getTodos.mockResolvedValue([todo, secondTodo]);
        service.getTodoSteps
            .mockImplementationOnce(() => new Promise((resolve) => {
                finishFirstStepLoad = resolve;
            }))
            .mockResolvedValue([]);

        routeParams.next(convertToParamMap({ id: todo.id }));
        await vi.waitFor(() => expect(service.getTodoSteps).toHaveBeenCalledTimes(2));
        routeParams.next(convertToParamMap({ id: secondTodo.id }));
        await vi.waitFor(() => expect((fixture.nativeElement.querySelector('#todo-detail-title') as HTMLInputElement).value).toBe(secondTodo.title));

        finishFirstStepLoad([firstStep]);
        await new Promise((resolve) => setTimeout(resolve, 0));
        fixture.detectChanges();

        expect((fixture.nativeElement.querySelector('#todo-detail-title') as HTMLInputElement).value).toBe(secondTodo.title);
        expect(fixture.nativeElement.querySelectorAll('.step-row')).toHaveLength(0);
        expect(fixture.nativeElement.querySelector('.steps-progress')).toBeNull();
    });
});