import 'fake-indexeddb/auto';

import { createStore } from 'idb-keyval';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';
import { TODO_STORE, TodoService, TodoWriteError } from './todo.service';
import { HouseholdSyncEngine, SyncEntity } from './household-sync-engine';

function syncTodo(id: string, fields: Record<string, unknown>, entityType: 'todo' | 'todo_step' = 'todo'): SyncEntity {
    return {
        key: id,
        scopeKey: '["user-1","household-1"]',
        accountId: 'user-1',
        householdId: 'household-1',
        entityType,
        localId: id,
        externalId: null,
        serverRevision: null,
        fields,
        parentLocalId: entityType === 'todo_step' ? 'todo-local-1' : null,
        parentExternalId: null,
        deletedLocally: false,
    };
}

function fakeSyncEngine(initialEntities: SyncEntity[] = []) {
    const entities = [...initialEntities];
    const engine = {
        read: vi.fn(async (_scope, entityType, parentLocalId) => entities.filter((entity) =>
            entity.entityType === entityType
            && (!parentLocalId || entity.parentLocalId === parentLocalId),
        )),
        create: vi.fn(async (_scope, entityType, fields, parentLocalId = null) => {
            const entity = syncTodo(
                `local-${crypto.randomUUID()}`,
                fields,
                entityType,
            );
            entity.parentLocalId = parentLocalId;
            entities.push(entity);
            return entity;
        }),
        patch: vi.fn(async (_scope, entityType, localId, field, value) => {
            const entity = entities.find((candidate) =>
                candidate.entityType === entityType && candidate.localId === localId,
            );
            if (!entity) return null;
            entity.fields[field] = value;
            return entity;
        }),
        delete: vi.fn(async (_scope, entityType, localId) => {
            const index = entities.findIndex((entity) =>
                entity.entityType === entityType && entity.localId === localId,
            );
            if (index >= 0) entities.splice(index, 1);
        }),
    };
    return engine;
}

describe('TodoService Household adapter', () => {
    it('reads local Household todos with their local identity and source', async () => {
        const engine = fakeSyncEngine([syncTodo('todo-local-1', {
            title: 'Cached task',
            note: null,
            createdAt: '2026-12-04T12:00:00.000Z',
            completedAt: null,
            favorite: false,
        })]);
        TestBed.configureTestingModule({
            providers: [
                TodoService,
                { provide: TODO_STORE, useValue: createStore(`todo-cache-${crypto.randomUUID()}`, 'test-store') },
                { provide: AuthService, useValue: { user: signal({ id: 'user-1' }), client: { from: vi.fn() } } },
                { provide: HouseholdSyncEngine, useValue: engine },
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

        const result = await TestBed.inject(TodoService).getTodos();
        expect(result).toEqual({
            source: 'local',
            items: [{
                id: 'todo-local-1',
                title: 'Cached task',
                note: null,
                createdAt: '2026-12-04T12:00:00.000Z',
                completedAt: null,
                favorite: false,
            }],
        });
        expect(engine.read).toHaveBeenCalledWith(
            { accountId: 'user-1', householdId: 'household-1' },
            'todo',
        );
    });

    it('reads Household todos and steps while the restored context is unverified', async () => {
        const from = vi.fn();
        const reconcileRemovedMembership = vi.fn();
        const engine = fakeSyncEngine([
            syncTodo('todo-local-1', {
                title: 'Cached task',
                note: null,
                createdAt: '2026-12-04T12:00:00.000Z',
                completedAt: null,
                favorite: false,
            }),
            syncTodo('step-local-1', { title: 'Cached step', completed: false, position: 0 }, 'todo_step'),
        ]);
        TestBed.configureTestingModule({
            providers: [
                TodoService,
                { provide: TODO_STORE, useValue: createStore(`todo-cache-${crypto.randomUUID()}`, 'test-store') },
                { provide: AuthService, useValue: { user: signal({ id: 'user-1' }), client: { from } } },
                { provide: HouseholdSyncEngine, useValue: engine },
                {
                    provide: HouseholdContextService,
                    useValue: {
                        activeContext: signal({ kind: 'household', id: 'household-1', name: 'Family' }),
                        memberships: signal([]),
                        selectionStatus: signal('unverified'),
                        reconcileRemovedMembership,
                    },
                },
            ],
        });

        const service = TestBed.inject(TodoService);
        const todos = await service.getTodos();
        const steps = await service.getTodoSteps('todo-local-1');

        expect(todos.source).toBe('local');
        expect(todos.items.map(({ id, title }) => ({ id, title })))
            .toEqual([{ id: 'todo-local-1', title: 'Cached task' }]);
        expect(steps.source).toBe('local');
        expect(steps.items.map(({ id, title }) => ({ id, title })))
            .toEqual([{ id: 'step-local-1', title: 'Cached step' }]);
        expect(reconcileRemovedMembership).not.toHaveBeenCalled();
        expect(from).not.toHaveBeenCalled();
    });

    it('creates a Household todo locally through the central engine', async () => {
        const engine = fakeSyncEngine();
        TestBed.configureTestingModule({
            providers: [
                TodoService,
                { provide: TODO_STORE, useValue: createStore(`todo-household-${crypto.randomUUID()}`, 'test-store') },
                { provide: AuthService, useValue: { user: signal({ id: 'user-1' }), client: { from: vi.fn() } } },
                { provide: HouseholdSyncEngine, useValue: engine },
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

        expect(engine.create).toHaveBeenCalledWith(
            { accountId: 'user-1', householdId: 'household-1' },
            'todo',
            {
                title: 'Shared task',
                note: null,
                createdAt: expect.any(String),
                completedAt: null,
                favorite: false,
            },
        );
        expect(todos).toMatchObject([{ title: 'Shared task', note: null }]);
    });

    it('reconciles and rejects writes when the active Household membership disappeared', async () => {
        const reconcileRemovedMembership = vi.fn();
        const from = vi.fn();
        const engine = fakeSyncEngine();

        TestBed.configureTestingModule({
            providers: [
                TodoService,
                { provide: TODO_STORE, useValue: createStore(`todo-household-${crypto.randomUUID()}`, 'test-store') },
                { provide: AuthService, useValue: { user: signal({ id: 'user-1' }), client: { from } } },
                { provide: HouseholdSyncEngine, useValue: engine },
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
        expect(engine.create).not.toHaveBeenCalled();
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