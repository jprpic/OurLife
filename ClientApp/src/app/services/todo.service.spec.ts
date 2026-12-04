import 'fake-indexeddb/auto';

import { createStore } from 'idb-keyval';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';
import { TODO_STORE, TodoService, TodoWriteError } from './todo.service';

describe('TodoService Household scope', () => {
    it('prefers live Todo reads and falls back to a fresh scoped snapshot only on network failure', async () => {
        let todoResult: { data: unknown; error: { message: string } | null } = {
            data: [{
                id: 'todo-1',
                household_id: 'household-1',
                title: 'Cached task',
                description: null,
                created_at: '2026-12-04T12:00:00.000Z',
                completed_at: null,
                favorite: false,
            }],
            error: null,
        };
        const order = vi.fn(async () => todoResult);
        const eq = vi.fn(() => ({ order }));
        const select = vi.fn(() => ({ eq }));

        TestBed.configureTestingModule({
            providers: [
                TodoService,
                { provide: TODO_STORE, useValue: createStore(`todo-cache-${crypto.randomUUID()}`, 'test-store') },
                {
                    provide: AuthService,
                    useValue: {
                        user: signal({ id: 'user-1' }),
                        client: { from: vi.fn(() => ({ select })) },
                    },
                },
                {
                    provide: HouseholdContextService,
                    useValue: {
                        activeContext: signal({ kind: 'household', id: 'household-1', name: 'Family' }),
                        memberships: signal([{ id: 'household-1', name: 'Family' }]),
                        selectionStatus: signal('verified'),
                        reconcileRemovedMembership: vi.fn(),
                    },
                },
            ],
        });

        const service = TestBed.inject(TodoService);
        const live = await service.getTodos();
        expect(live.source).toBe('live');
        expect(live.items).toMatchObject([{ id: 'todo-1', title: 'Cached task' }]);

        todoResult = { data: null, error: { message: 'offline' } };
        const cached = await service.getTodos();
        expect(cached.source).toBe('cached');
        expect(cached.items).toMatchObject([{ id: 'todo-1', title: 'Cached task' }]);

        todoResult = { data: [], error: null };
        const emptyLive = await service.getTodos();
        expect(emptyLive).toEqual({ source: 'live', items: [] });

        todoResult = { data: null, error: { message: 'offline' } };
        const emptyCached = await service.getTodos();
        expect(emptyCached).toEqual(expect.objectContaining({ source: 'cached', items: [] }));
    });

    it('adds a Todo to the active Household after a confirming row is returned', async () => {
        const insert = vi.fn(() => ({
            select: vi.fn(async () => ({
                data: [{
                    id: 'todo-household-1',
                    household_id: 'household-1',
                    title: 'Shared task',
                    description: null,
                    created_at: '2026-12-04T12:00:00.000Z',
                    completed_at: null,
                    favorite: false,
                }],
                error: null,
            })),
        }));
        const from = vi.fn(() => ({
            insert,
            select: vi.fn(() => ({
                eq: vi.fn(() => ({
                    order: vi.fn(async () => ({
                        data: [{
                            id: 'todo-household-1',
                            household_id: 'household-1',
                            title: 'Shared task',
                            description: null,
                            created_at: '2026-12-04T12:00:00.000Z',
                            completed_at: null,
                            favorite: false,
                        }],
                        error: null,
                    })),
                })),
            })),
        }));

        TestBed.configureTestingModule({
            providers: [
                TodoService,
                { provide: TODO_STORE, useValue: createStore(`todo-household-${crypto.randomUUID()}`, 'test-store') },
                { provide: AuthService, useValue: { client: { from } } },
                {
                    provide: HouseholdContextService,
                    useValue: {
                        activeContext: signal({ kind: 'household', id: 'household-1', name: 'Family' }),
                        memberships: signal([{ id: 'household-1', name: 'Family' }]),
                        reconcileRemovedMembership: vi.fn(),
                    },
                },
            ],
        });

        const service = TestBed.inject(TodoService);
        const todos = await service.addTodo('shared task');

        expect(todos).toMatchObject([{
            id: 'todo-household-1',
            title: 'Shared task',
            note: null,
            completedAt: null,
            favorite: false,
        }]);
        expect(insert).toHaveBeenCalledWith({
            household_id: 'household-1',
            title: 'Shared task',
            description: null,
            favorite: false,
        });
    });

    it('throws a visible needs-connection result when a Household write is not confirmed', async () => {
        const insert = vi.fn(() => ({
            select: vi.fn(async () => ({ data: null, error: { message: 'offline' } })),
        }));

        TestBed.configureTestingModule({
            providers: [
                TodoService,
                { provide: TODO_STORE, useValue: createStore(`todo-household-${crypto.randomUUID()}`, 'test-store') },
                { provide: AuthService, useValue: { client: { from: vi.fn(() => ({ insert })) } } },
                {
                    provide: HouseholdContextService,
                    useValue: {
                        activeContext: signal({ kind: 'household', id: 'household-1', name: 'Family' }),
                        memberships: signal([{ id: 'household-1', name: 'Family' }]),
                        reconcileRemovedMembership: vi.fn(),
                    },
                },
            ],
        });

        await expect(TestBed.inject(TodoService).addTodo('Shared task')).rejects.toEqual(
            expect.objectContaining<TodoWriteError>({ reason: 'needs-connection' }),
        );
    });

    it('reconciles and rejects writes when the active Household membership disappeared', async () => {
        const reconcileRemovedMembership = vi.fn();
        const from = vi.fn();

        TestBed.configureTestingModule({
            providers: [
                TodoService,
                { provide: TODO_STORE, useValue: createStore(`todo-household-${crypto.randomUUID()}`, 'test-store') },
                { provide: AuthService, useValue: { client: { from } } },
                {
                    provide: HouseholdContextService,
                    useValue: {
                        activeContext: signal({ kind: 'household', id: 'household-1', name: 'Family' }),
                        memberships: signal([]),
                        reconcileRemovedMembership,
                    },
                },
            ],
        });

        await expect(TestBed.inject(TodoService).addTodo('Shared task')).rejects.toEqual(
            expect.objectContaining<TodoWriteError>({ reason: 'unavailable-membership' }),
        );
        expect(reconcileRemovedMembership).toHaveBeenCalledWith('household-1');
        expect(from).not.toHaveBeenCalled();
    });
});

describe('TodoService todo steps', () => {
    it('adds non-empty steps at the end and keeps them after the service is recreated', async () => {
        const store = createStore(`todo-steps-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const todo = (await service.addTodo('Meal prep'))[0];

        expect(await service.addTodoStep('missing-todo', 'orphan step')).toBeNull();
        expect(await service.addTodoStep(todo.id, 'prepare ingredients')).toMatchObject({
            todoId: todo.id,
            title: 'Prepare ingredients',
            completed: false,
            position: 0,
        });
        expect(await service.addTodoStep(todo.id, 'chop vegetables')).toMatchObject({
            todoId: todo.id,
            title: 'Chop vegetables',
            completed: false,
            position: 1,
        });
        expect(await service.addTodoStep(todo.id, '   ')).toBeNull();

        const reloaded = new TodoService(store);
        const steps = (await reloaded.getTodoSteps(todo.id)).items;
        expect(steps.map(({ title, position }) => ({ title, position }))).toEqual([
            { title: 'Prepare ingredients', position: 0 },
            { title: 'Chop vegetables', position: 1 },
        ]);
    });

    it('reorders only one todo steps and preserves their completion state', async () => {
        const store = createStore(`todo-steps-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const firstTodo = (await service.addTodo('First parent'))[0];
        const secondTodo = (await service.addTodo('Second parent'))[0];
        const firstStep = await service.addTodoStep(firstTodo.id, 'first');
        const secondStep = await service.addTodoStep(firstTodo.id, 'second');
        const otherStep = await service.addTodoStep(secondTodo.id, 'other todo');
        await service.toggleTodoStep(secondStep!.id);

        await service.reorderTodoSteps(firstTodo.id, [secondStep!.id, firstStep!.id]);

        const reloaded = new TodoService(store);
        const reordered = (await reloaded.getTodoSteps(firstTodo.id)).items;
        expect(reordered.map(({ id, position, completed }) => ({ id, position, completed }))).toEqual([
            { id: secondStep!.id, position: 0, completed: true },
            { id: firstStep!.id, position: 1, completed: false },
        ]);
        expect((await reloaded.getTodoSteps(secondTodo.id)).items).toMatchObject([
            { id: otherStep!.id, title: 'Other todo', position: 0, completed: false },
        ]);
    });

    it('saves a capitalized title explicitly and deletes only the selected step', async () => {
        const store = createStore(`todo-steps-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const todo = (await service.addTodo('Edit steps'))[0];
        const editedStep = await service.addTodoStep(todo.id, 'original');
        const remainingStep = await service.addTodoStep(todo.id, 'keep this');

        expect(await service.updateTodoStepTitle(editedStep!.id, 'updated title')).toMatchObject({
            id: editedStep!.id,
            title: 'Updated title',
            completed: false,
            position: 0,
        });
        expect(await service.updateTodoStepTitle(editedStep!.id, '  ')).toBeNull();
        expect(await service.deleteTodoStep(editedStep!.id)).toMatchObject([
            { id: remainingStep!.id, title: 'Keep this', completed: false, position: 0 },
        ]);

        const reloaded = new TodoService(store);
        expect((await reloaded.getTodoSteps(todo.id)).items).toMatchObject([
            { id: remainingStep!.id, title: 'Keep this', position: 0 },
        ]);
    });

    it('keeps step completion independent from parent todo completion', async () => {
        const store = createStore(`todo-steps-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const todos = await service.addTodo('parent todo');
        const step = await service.addTodoStep(todos[0].id, 'child action');

        await service.toggleTodoStep(step!.id);
        expect((await service.getTodos()).items[0].completedAt).toBeNull();
        expect((await service.getTodoSteps(todos[0].id)).items[0].completed).toBe(true);

        await service.toggleTodo(todos[0].id);
        expect((await service.getTodos()).items[0].completedAt).not.toBeNull();
        expect((await service.getTodoSteps(todos[0].id)).items[0].completed).toBe(true);

        await service.toggleTodo(todos[0].id);
        expect((await service.getTodos()).items[0].completedAt).toBeNull();
        expect((await service.getTodoSteps(todos[0].id)).items[0].completed).toBe(true);

        await service.toggleTodoStep(step!.id);
        expect((await service.getTodos()).items[0].completedAt).toBeNull();
        expect((await service.getTodoSteps(todos[0].id)).items[0].completed).toBe(false);
    });

    it('removes a deleted todo and its steps without affecting other todos', async () => {
        const store = createStore(`todo-steps-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const deletedTodo = (await service.addTodo('Delete parent'))[0];
        const retainedTodo = (await service.addTodo('Keep parent'))[0];
        await service.addTodoStep(deletedTodo.id, 'remove this step');
        const retainedStep = await service.addTodoStep(retainedTodo.id, 'keep this step');

        await service.deleteTodo(deletedTodo.id);

        const reloaded = new TodoService(store);
        expect((await reloaded.getTodos()).items.map(({ id }) => id)).toEqual([retainedTodo.id]);
        expect((await reloaded.getTodoSteps(deletedTodo.id)).items).toEqual([]);
        expect((await reloaded.getTodoSteps(retainedTodo.id)).items).toMatchObject([
            { id: retainedStep!.id, title: 'Keep this step', position: 0 },
        ]);
    });
});