import 'fake-indexeddb/auto';

import { ErrorHandler, signal } from '@angular/core';
import { createStore, get, set } from 'idb-keyval';
import { describe, expect, it, vi } from 'vitest';

import { TodoItem } from '../models/todo.model';
import { AuthService } from './auth.service';
import {
    ActiveContext,
    HouseholdContextService,
    HouseholdMembership,
    HouseholdSelectionStatus,
} from './household-context.service';
import {
    HouseholdSyncEngine,
    HouseholdSyncRepository,
    HouseholdSyncRpcAdapter,
    SyncEntityType,
    SyncRemoteEntity,
    SyncScope,
} from './household-sync-engine';
import { TodoService } from './todo.service';

const householdScope: SyncScope = { accountId: 'user-1', householdId: 'household-1' };

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

function createRemote(
    entityType: SyncEntityType,
    entityId: string,
    fields: Record<string, unknown>,
    revision = 1,
): SyncRemoteEntity {
    return { entityType, entityId, serverRevision: revision, deletedAt: null, fields };
}

function createRpc(overrides: Partial<HouseholdSyncRpcAdapter> = {}): HouseholdSyncRpcAdapter {
    return {
        create: vi.fn(async (_scope, entity) =>
            createRemote(entity.entityType, `external-${entity.localId}`, entity.fields)),
        patch: vi.fn(async () => ({ serverRevision: 2 })),
        delete: vi.fn(async () => ({ serverRevision: 3 })),
        pullDelta: vi.fn(async (_scope, entityType, afterRevision) => ({
            status: 'ok' as const,
            entityType,
            entities: [],
            highWaterRevision: afterRevision,
        })),
        pullSnapshot: vi.fn(async (_scope, entityType) => ({
            status: 'ok' as const,
            entityType,
            entities: [],
            highWaterRevision: 0,
        })),
        ...overrides,
    };
}

function createContext(options: {
    activeContext?: ActiveContext;
    memberships?: HouseholdMembership[];
    selectionStatus?: HouseholdSelectionStatus;
} = {}) {
    return {
        activeContext: signal<ActiveContext>(
            options.activeContext ?? { kind: 'household', id: 'household-1', name: 'Family' },
        ),
        memberships: signal<HouseholdMembership[]>(
            options.memberships ?? [{ id: 'household-1', name: 'Family' }],
        ),
        selectionStatus: signal<HouseholdSelectionStatus>(options.selectionStatus ?? 'verified'),
        reconcileRemovedMembership: vi.fn(),
    };
}

class ManualSyncEngine extends HouseholdSyncEngine {
    autoProcess = true;

    override processHousehold(scope: SyncScope): Promise<void> {
        return this.autoProcess ? super.processHousehold(scope) : Promise.resolve();
    }
}

function createHarness(options: {
    rpc?: HouseholdSyncRpcAdapter;
    context?: ReturnType<typeof createContext>;
} = {}) {
    const rpc = options.rpc ?? createRpc();
    const repository = new HouseholdSyncRepository(`todo-sync-${crypto.randomUUID()}`);
    const engine = new ManualSyncEngine(
        repository,
        rpc,
        { handleError: vi.fn() } as unknown as ErrorHandler,
    );
    const context = options.context ?? createContext();
    const service = new TodoService(
        createStore(`todo-store-${crypto.randomUUID()}`, 'test-store'),
        { user: signal({ id: 'user-1' }) } as unknown as AuthService,
        context as unknown as HouseholdContextService,
        engine,
    );
    return { rpc, repository, engine, service, context };
}

describe('TodoService Household adapter', () => {
    it('reports the remote creation instant for a todo first seen through a pull', async () => {
        const rpc = createRpc({
            pullDelta: vi.fn(async (_scope, entityType, afterRevision) => entityType === 'todo'
                ? {
                    status: 'ok' as const,
                    entityType,
                    entities: [createRemote('todo', 'remote-todo', {
                        title: 'Remote task',
                        note: null,
                        createdAt: '2026-12-01T08:30:00.000Z',
                        completedAt: null,
                        favorite: false,
                    }, 1)],
                    highWaterRevision: 1,
                }
                : {
                    status: 'ok' as const,
                    entityType,
                    entities: [],
                    highWaterRevision: afterRevision,
                }),
        });
        const harness = createHarness({ rpc });

        await harness.engine.processHousehold(householdScope);

        const [todo] = (await harness.service.getTodos()).items;
        expect(todo.createdAt).toBe('2026-12-01T08:30:00.000Z');
    });

    it('orders a local and a remote todo by their creation instants', async () => {
        const olderInstant = new Date(Date.now() - 86_400_000).toISOString();
        const rpc = createRpc({
            pullDelta: vi.fn(async (_scope, entityType, afterRevision) => entityType === 'todo'
                ? {
                    status: 'ok' as const,
                    entityType,
                    entities: [createRemote('todo', 'remote-older', {
                        title: 'Remote task',
                        note: null,
                        createdAt: olderInstant,
                        completedAt: null,
                        favorite: false,
                    }, 1)],
                    highWaterRevision: 1,
                }
                : {
                    status: 'ok' as const,
                    entityType,
                    entities: [],
                    highWaterRevision: afterRevision,
                }),
        });
        const harness = createHarness({ rpc });

        const [local] = await harness.service.addTodo('Local task');
        await harness.engine.processHousehold(householdScope);

        const items = (await harness.service.getTodos()).items;
        expect(items.map((todo) => todo.title)).toEqual(['Local task', 'Remote task']);
        expect(items[0].id).toBe(local.id);
    });

    it('shows a Household todo before its create RPC resolves and marks it synced after acknowledgment', async () => {
        const create = deferred<SyncRemoteEntity>();
        const rpc = createRpc({ create: vi.fn(() => create.promise) });
        const harness = createHarness({ rpc });

        const todos = await harness.service.addTodo('shared task');

        expect(todos).toMatchObject([{
            title: 'Shared task',
            note: null,
            completedAt: null,
            favorite: false,
            syncStatus: 'pending',
        }]);
        expect(await harness.repository.listOutbox(householdScope))
            .toMatchObject([{ kind: 'create', entityType: 'todo' }]);
        await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledOnce());

        const [todo] = todos;
        create.resolve(createRemote('todo', 'external-todo-1', {
            title: 'Shared task',
            note: null,
            createdAt: todo.createdAt,
            completedAt: null,
            favorite: false,
        }));
        await harness.engine.processHousehold(householdScope);

        expect((await harness.service.getTodos()).items)
            .toMatchObject([{ id: todo.id, syncStatus: 'synced' }]);
        expect(await harness.repository.listOutbox(householdScope)).toEqual([]);
    });

    it('updates edited Household todo fields locally before their patch RPCs resolve', async () => {
        const patch = deferred<{ serverRevision: number }>();
        const rpc = createRpc({ patch: vi.fn(() => patch.promise) });
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Original task');
        await harness.engine.processHousehold(householdScope);

        const updated = await harness.service.updateTodo({
            ...todo,
            title: 'Edited task',
            note: 'Edited note',
            completedAt: '2026-12-08T10:00:00.000Z',
            favorite: true,
        });

        expect(updated).toMatchObject([{
            id: todo.id,
            title: 'Edited task',
            note: 'Edited note',
            completedAt: '2026-12-08T10:00:00.000Z',
            favorite: true,
        }]);
        expect(await harness.repository.listOutbox(householdScope)).toHaveLength(4);

        patch.resolve({ serverRevision: 2 });
        await harness.engine.processHousehold(householdScope);

        expect((await harness.service.getTodos()).items[0].syncStatus).toBe('synced');
    });

    it('patches only the Household todo fields that actually changed', async () => {
        const patch = deferred<{ serverRevision: number }>();
        const rpc = createRpc({ patch: vi.fn(() => patch.promise) });
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Original task');
        await harness.engine.processHousehold(householdScope);

        await harness.service.updateTodo({ ...todo });
        expect(rpc.patch).not.toHaveBeenCalled();

        await harness.service.updateTodo({ ...todo, favorite: true });
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalledOnce());
        expect(rpc.patch).toHaveBeenCalledWith(
            householdScope,
            'todo',
            `external-${todo.id}`,
            'favorite',
            true,
        );

        patch.resolve({ serverRevision: 2 });
        await harness.engine.processHousehold(householdScope);
    });

    it('creates Household todos without a due date and patches only changed due dates', async () => {
        const rpc = createRpc();
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Due task');

        expect(todo.dueDate).toBeNull();
        expect(await harness.repository.listOutbox(householdScope))
            .toMatchObject([{ kind: 'create', createFields: { dueDate: null } }]);
        await harness.engine.processHousehold(householdScope);

        vi.mocked(rpc.patch).mockClear();
        const updated = await harness.service.updateTodo({ ...todo, dueDate: '2026-12-31' });
        expect(updated[0].dueDate).toBe('2026-12-31');
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalledOnce());
        expect(vi.mocked(rpc.patch).mock.calls.map((call) => [call[3], call[4]]))
            .toEqual([['dueDate', '2026-12-31']]);
        await harness.engine.processHousehold(householdScope);

        vi.mocked(rpc.patch).mockClear();
        await harness.service.updateTodo({ ...updated[0], title: 'Renamed task' });
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalledOnce());
        expect(vi.mocked(rpc.patch).mock.calls.map((call) => call[3])).toEqual(['title']);
        await harness.engine.processHousehold(householdScope);

        vi.mocked(rpc.patch).mockClear();
        const cleared = await harness.service.updateTodo({
            ...(await harness.service.getTodos()).items[0],
            dueDate: null,
        });
        expect(cleared[0].dueDate).toBeNull();
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalledOnce());
        expect(vi.mocked(rpc.patch).mock.calls.map((call) => [call[3], call[4]]))
            .toEqual([['dueDate', null]]);
        await harness.engine.processHousehold(householdScope);
    });

    it('maps a pulled Household todo with no due date to null', async () => {
        const rpc = createRpc({
            pullDelta: vi.fn(async (_scope, entityType, afterRevision) => entityType === 'todo'
                ? {
                    status: 'ok' as const,
                    entityType,
                    entities: [createRemote('todo', 'remote-todo', {
                        title: 'Remote task',
                        note: null,
                        createdAt: '2026-12-01T08:30:00.000Z',
                        completedAt: null,
                        favorite: false,
                    }, 1)],
                    highWaterRevision: 1,
                }
                : {
                    status: 'ok' as const,
                    entityType,
                    entities: [],
                    highWaterRevision: afterRevision,
                }),
        });
        const harness = createHarness({ rpc });

        await harness.engine.processHousehold(householdScope);

        expect((await harness.service.getTodos()).items[0].dueDate).toBeNull();
    });

    it('completes and reopens a Household todo locally while preserving favorite', async () => {
        const harness = createHarness();
        const [todo] = await harness.service.addTodo('Long task');
        await harness.engine.processHousehold(householdScope);

        const recentlyCompletedAt = new Date(Date.now() - 9_000).toISOString();
        await harness.service.updateTodo({ ...todo, favorite: true, completedAt: recentlyCompletedAt });
        const reopenedRecently = await harness.service.toggleTodo(todo.id);
        expect(reopenedRecently[0]).toMatchObject({ completedAt: null, favorite: true });

        const completing = await harness.service.toggleTodo(todo.id);
        expect(completing[0].completedAt).not.toBeNull();
        expect(completing[0].favorite).toBe(true);

        const completedLongAgo = new Date(Date.now() - 11_000).toISOString();
        await harness.service.updateTodo({
            ...completing[0],
            favorite: true,
            completedAt: completedLongAgo,
        });
        const reopenedLongAgo = await harness.service.toggleTodo(todo.id);
        expect(reopenedLongAgo[0]).toMatchObject({ completedAt: null, favorite: true });
    });

    it('patches only the fields changed by a Household reopen', async () => {
        const rpc = createRpc();
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Long task');
        await harness.engine.processHousehold(householdScope);

        await harness.service.updateTodo({
            ...todo,
            favorite: true,
            completedAt: new Date(Date.now() - 9_000).toISOString(),
        });
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalledTimes(2));
        vi.mocked(rpc.patch).mockClear();

        await harness.service.toggleTodo(todo.id);
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalled());
        expect(vi.mocked(rpc.patch).mock.calls.map((call) => call[3])).toEqual(['completedAt']);
    });

    it('patches only completedAt when reopening a long-done Household favorite', async () => {
        const rpc = createRpc();
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Long done task');
        await harness.engine.processHousehold(householdScope);

        await harness.service.updateTodo({
            ...todo,
            favorite: true,
            completedAt: new Date(Date.now() - 11_000).toISOString(),
        });
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalled());
        vi.mocked(rpc.patch).mockClear();

        const reopened = await harness.service.toggleTodo(todo.id);
        expect(reopened[0]).toMatchObject({ completedAt: null, favorite: true });
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalled());
        expect(vi.mocked(rpc.patch).mock.calls.map((call) => call[3])).toEqual(['completedAt']);
    });

    it('toggles a Household todo favorite before the patch RPC resolves', async () => {
        const patch = deferred<{ serverRevision: number }>();
        const rpc = createRpc({ patch: vi.fn(() => patch.promise) });
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Star me');
        await harness.engine.processHousehold(householdScope);

        const favorited = await harness.service.toggleTodoFavorite(todo.id);

        expect(favorited[0]).toMatchObject({ id: todo.id, favorite: true, syncStatus: 'pending' });

        patch.resolve({ serverRevision: 2 });
        await harness.engine.processHousehold(householdScope);
        expect((await harness.service.getTodos()).items[0].syncStatus).toBe('synced');
    });

    it('hides a deleted Household todo and its steps and removes step tombstones', async () => {
        const harness = createHarness();
        const [todo] = await harness.service.addTodo('Parent task');
        const step = await harness.service.addTodoStep(todo.id, 'step one');
        expect(step).not.toBeNull();
        await harness.engine.processHousehold(householdScope);
        const stepExternalId = (await harness.engine.read(householdScope, 'todo_step'))[0].externalId;
        expect(stepExternalId).toBeTruthy();

        vi.mocked(harness.rpc.pullDelta).mockImplementation(async (_scope, entityType, afterRevision) => ({
            status: 'ok',
            entityType,
            entities: entityType === 'todo_step'
                ? [{
                    entityType,
                    entityId: stepExternalId!,
                    serverRevision: afterRevision + 1,
                    deletedAt: new Date().toISOString(),
                    fields: null,
                }]
                : [],
            highWaterRevision: afterRevision + 1,
        }));
        await harness.engine.processHousehold(householdScope);
        expect((await harness.service.getTodoSteps(todo.id)).items).toEqual([]);
        expect((await harness.service.getTodos()).items.map((item) => item.id)).toEqual([todo.id]);

        await harness.service.deleteTodo(todo.id);

        expect((await harness.service.getTodos()).items).toEqual([]);
        expect((await harness.service.getTodoSteps(todo.id)).items).toEqual([]);
    });

    it('shows a Household todo step immediately and holds its create until the parent has an external id', async () => {
        const todoCreate = deferred<SyncRemoteEntity>();
        const stepCreate = deferred<SyncRemoteEntity>();
        const rpc = createRpc({
            create: vi.fn((_scope, entity) =>
                entity.entityType === 'todo' ? todoCreate.promise : stepCreate.promise),
        });
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Parent task');

        const step = await harness.service.addTodoStep(todo.id, 'child step');

        expect(step).toMatchObject({
            todoId: todo.id,
            title: 'Child step',
            position: 0,
            syncStatus: 'pending',
        });
        await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledOnce());
        expect(rpc.create).toHaveBeenCalledWith(
            householdScope,
            expect.objectContaining({ entityType: 'todo' }),
            null,
            expect.any(String),
        );
        expect((await harness.repository.listOutbox(householdScope))
            .filter((operation) => operation.entityType === 'todo_step')).toHaveLength(1);

        todoCreate.resolve(createRemote('todo', 'external-todo-1', {
            title: 'Parent task',
            note: null,
            createdAt: todo.createdAt,
            completedAt: null,
            favorite: false,
        }));
        await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledTimes(2));
        const stepCall = vi.mocked(rpc.create).mock.calls[1];
        expect(stepCall[1]).toMatchObject({ entityType: 'todo_step', parentLocalId: todo.id });
        expect(stepCall[2]).toBe('external-todo-1');

        stepCreate.resolve(createRemote('todo_step', 'external-step-1', {
            title: 'Child step',
            completed: false,
            position: 0,
        }));
        await harness.engine.processHousehold(householdScope);

        expect((await harness.service.getTodoSteps(todo.id)).items)
            .toMatchObject([{ id: step!.id, syncStatus: 'synced' }]);
    });

    it('edits, completes, and reorders Household todo steps locally and enqueues field patches', async () => {
        const patch = deferred<{ serverRevision: number }>();
        const rpc = createRpc({ patch: vi.fn(() => patch.promise) });
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Parent task');
        const first = await harness.service.addTodoStep(todo.id, 'first step');
        const second = await harness.service.addTodoStep(todo.id, 'second step');
        await harness.engine.processHousehold(householdScope);

        const renamed = await harness.service.updateTodoStepTitle(first!.id, 'renamed step');
        expect(renamed).toMatchObject({ id: first!.id, title: 'Renamed step', completed: false });

        const toggled = await harness.service.toggleTodoStep(second!.id);
        expect(toggled).toMatchObject({ id: second!.id, completed: true });

        const reordered = await harness.service.reorderTodoSteps(todo.id, [second!.id, first!.id]);
        expect(reordered.map(({ id, position }) => [id, position]))
            .toEqual([[second!.id, 0], [first!.id, 1]]);

        patch.resolve({ serverRevision: 2 });
        await harness.engine.processHousehold(householdScope);

        const patchedFields = vi.mocked(rpc.patch).mock.calls.map((call) => call[3]);
        expect(patchedFields).toEqual(expect.arrayContaining(['title', 'completed', 'position']));
        expect((await harness.service.getTodoSteps(todo.id)).items)
            .toMatchObject([
                { id: second!.id, completed: true, position: 0 },
                { id: first!.id, completed: false, position: 1 },
            ]);
    });

    it('deletes a Household todo step and repacks the remaining positions locally', async () => {
        const harness = createHarness();
        const [todo] = await harness.service.addTodo('Parent task');
        const first = await harness.service.addTodoStep(todo.id, 'first');
        const middle = await harness.service.addTodoStep(todo.id, 'middle');
        const last = await harness.service.addTodoStep(todo.id, 'last');
        await harness.engine.processHousehold(householdScope);

        const remaining = await harness.service.deleteTodoStep(middle!.id);

        expect(remaining.map(({ id, position }) => [id, position]))
            .toEqual([[first!.id, 0], [last!.id, 1]]);
        expect((await harness.service.getTodoSteps(todo.id)).items.map(({ id, position }) => [id, position]))
            .toEqual([[first!.id, 0], [last!.id, 1]]);
    });

    it('delivers a Household todo create before its follow-up field patch', async () => {
        const events: string[] = [];
        const create = deferred<SyncRemoteEntity>();
        const rpc = createRpc({
            create: vi.fn(() => {
                events.push('create');
                return create.promise;
            }),
            patch: vi.fn(async (_scope, _type, _id, field) => {
                events.push(`patch:${field}`);
                return { serverRevision: 2 };
            }),
        });
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Original task');
        await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledOnce());

        await harness.service.updateTodo({ ...todo, title: 'Edited task' });

        expect(events).toEqual(['create']);

        create.resolve(createRemote('todo', 'external-todo-1', {
            title: 'Original task',
            note: null,
            createdAt: todo.createdAt,
            completedAt: null,
            favorite: false,
        }));
        await harness.engine.processHousehold(householdScope);

        expect(events).toEqual(['create', 'patch:title']);
    });

    it('cancels a delete of an unsent Household todo create without sending an RPC', async () => {
        const rpc = createRpc();
        const harness = createHarness({ rpc });
        harness.engine.autoProcess = false;

        const [todo] = await harness.service.addTodo('Unsent task');
        await harness.service.deleteTodo(todo.id);

        expect(await harness.repository.listOutbox(householdScope)).toEqual([]);

        harness.engine.autoProcess = true;
        await harness.engine.processHousehold(householdScope);

        expect(rpc.create).not.toHaveBeenCalled();
        expect(rpc.delete).not.toHaveBeenCalled();
        expect((await harness.service.getTodos()).items).toEqual([]);
    });

    it('completes an already-submitted Household todo create before sending its delete', async () => {
        const events: string[] = [];
        const create = deferred<SyncRemoteEntity>();
        const rpc = createRpc({
            create: vi.fn(() => {
                events.push('create');
                return create.promise;
            }),
            delete: vi.fn(async () => {
                events.push('delete');
                return { serverRevision: 3 };
            }),
        });
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Delete me');
        await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledOnce());

        await harness.service.deleteTodo(todo.id);
        expect((await harness.service.getTodos()).items).toEqual([]);

        create.resolve(createRemote('todo', 'external-todo-1', {
            title: 'Delete me',
            note: null,
            createdAt: todo.createdAt,
            completedAt: null,
            favorite: false,
        }));
        await harness.engine.processHousehold(householdScope);

        expect(events).toEqual(['create', 'delete']);
        expect(rpc.delete).toHaveBeenCalledWith(householdScope, 'todo', 'external-todo-1');
    });

    it('keeps a Household todo visible and retryable after a failed create RPC', async () => {
        let attempts = 0;
        const rpc = createRpc({
            create: vi.fn(async (_scope, entity) => {
                attempts++;
                if (attempts === 1) throw new Error('offline');
                return createRemote(entity.entityType, 'external-todo-1', entity.fields);
            }),
        });
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Offline task');

        await vi.waitFor(async () => {
            expect((await harness.service.getTodos()).items[0].syncStatus).toBe('failed');
        });
        expect((await harness.service.getTodos()).items[0]).toMatchObject({
            id: todo.id,
            title: 'Offline task',
            syncStatus: 'failed',
        });
        expect((await harness.repository.listOutbox(householdScope))[0])
            .toMatchObject({ kind: 'create', failed: true });

        await harness.engine.processHousehold(householdScope);

        expect(attempts).toBe(2);
        expect((await harness.service.getTodos()).items[0].syncStatus).toBe('synced');
    });

    it('rejects Household reads and writes when a verified membership disappeared', async () => {
        const harness = createHarness({
            context: createContext({ memberships: [], selectionStatus: 'verified' }),
        });

        await expect(harness.service.getTodos()).rejects.toEqual(
            expect.objectContaining({ reason: 'unavailable-membership' }),
        );
        await expect(harness.service.addTodo('Shared task')).rejects.toEqual(
            expect.objectContaining({ reason: 'unavailable-membership' }),
        );

        expect(harness.context.reconcileRemovedMembership).toHaveBeenCalledWith('household-1');
        expect(harness.rpc.create).not.toHaveBeenCalled();
        expect(await harness.repository.listOutbox(householdScope)).toEqual([]);
    });

    it('reads and writes the local snapshot while the restored Household context is unverified', async () => {
        const harness = createHarness({
            context: createContext({ memberships: [], selectionStatus: 'unverified' }),
        });

        const [todo] = await harness.service.addTodo('Cached task');
        const step = await harness.service.addTodoStep(todo.id, 'cached step');

        const todos = await harness.service.getTodos();
        const steps = await harness.service.getTodoSteps(todo.id);

        expect(todos).toMatchObject({
            source: 'local',
            items: [expect.objectContaining({ id: todo.id, title: 'Cached task' })],
        });
        expect(steps).toMatchObject({
            source: 'local',
            items: [expect.objectContaining({ id: step!.id, title: 'Cached step' })],
        });
        expect(harness.context.reconcileRemovedMembership).not.toHaveBeenCalled();
    });

    it('maps pending field names so the detail surface can describe unsynced work', async () => {
        const patch = deferred<{ serverRevision: number }>();
        const rpc = createRpc({ patch: vi.fn(() => patch.promise) });
        const harness = createHarness({ rpc });
        const [todo] = await harness.service.addTodo('Original task');
        const step = await harness.service.addTodoStep(todo.id, 'first step');
        await harness.engine.processHousehold(householdScope);

        await harness.service.updateTodo({ ...todo, title: 'Edited task', note: 'Edited note' });
        await harness.service.updateTodoStepTitle(step!.id, 'renamed step');

        const pendingTodo = (await harness.service.getTodos()).items[0];
        expect(pendingTodo.syncStatus).toBe('pending');
        expect(pendingTodo.pendingFields).toEqual(expect.arrayContaining(['title', 'note']));
        const pendingStep = (await harness.service.getTodoSteps(todo.id)).items[0];
        expect(pendingStep.syncStatus).toBe('pending');
        expect(pendingStep.pendingFields).toEqual(['title']);

        patch.resolve({ serverRevision: 2 });
        await harness.engine.processHousehold(householdScope);

        expect((await harness.service.getTodos()).items[0].syncStatus).toBe('synced');
        expect((await harness.service.getTodoSteps(todo.id)).items[0].syncStatus).toBe('synced');
    });

    it('exposes the settled Household sync version and reports none for Personal context', async () => {
        const harness = createHarness();
        const before = harness.service.syncVersion();

        await harness.engine.processHousehold(householdScope);

        expect(harness.service.syncVersion()).toBe(harness.engine.syncVersion());
        expect(harness.service.syncVersion()).toBeGreaterThan(before);

        const personal = new TodoService(createStore(`todo-personal-${crypto.randomUUID()}`, 'test-store'));
        expect(personal.syncVersion()).toBe(0);
    });
});

describe('TodoService Personal adapter', () => {
    it('keeps Personal todos and steps in local storage without Household sync identity', async () => {
        const store = createStore(`todo-personal-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const [todo] = await service.addTodo('personal task');
        const step = await service.addTodoStep(todo.id, 'personal step');

        await service.updateTodo({ ...todo, note: 'local note', favorite: true });
        await service.toggleTodoStep(step!.id);
        await service.toggleTodo(todo.id);
        await service.reorderTodoSteps(todo.id, [step!.id]);
        await service.deleteTodoStep(step!.id);

        const storedTodos = await get<TodoItem[]>('todos', store);
        expect(storedTodos).toMatchObject([{
            id: todo.id,
            title: 'Personal task',
            note: 'local note',
            favorite: true,
        }]);
        expect(Object.keys(storedTodos![0])).not.toContain('externalId');
        expect(Object.keys(storedTodos![0])).not.toContain('syncStatus');
        expect(await get(`todo-step:${step!.id}`, store)).toBeUndefined();
    });

    it('preserves favorite when completing and reopening a Personal todo', async () => {
        const store = createStore(`todo-personal-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const [todo] = await service.addTodo('Favorite task');

        await service.updateTodo({
            ...todo,
            favorite: true,
            completedAt: new Date(Date.now() - 9_000).toISOString(),
        });
        const reopenedRecently = await service.toggleTodo(todo.id);
        expect(reopenedRecently[0]).toMatchObject({ completedAt: null, favorite: true });

        const completed = await service.toggleTodo(todo.id);
        expect(completed[0].completedAt).not.toBeNull();
        expect(completed[0].favorite).toBe(true);

        await service.updateTodo({
            ...completed[0],
            favorite: true,
            completedAt: new Date(Date.now() - 11_000).toISOString(),
        });
        const reopenedLongAgo = await service.toggleTodo(todo.id);
        expect(reopenedLongAgo[0]).toMatchObject({ completedAt: null, favorite: true });
    });

    it('creates Personal todos without a due date and persists due dates and clears across recreation', async () => {
        const store = createStore(`todo-personal-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const [todo] = await service.addTodo('Due task');
        expect(todo.dueDate).toBeNull();

        await service.updateTodo({ ...todo, dueDate: '2026-12-31' });
        const recreated = new TodoService(store);
        expect((await recreated.getTodos()).items[0].dueDate).toBe('2026-12-31');

        const [stored] = (await recreated.getTodos()).items;
        await recreated.updateTodo({ ...stored, dueDate: null });
        expect((await new TodoService(store).getTodos()).items[0].dueDate).toBeNull();
    });

    it('reads legacy Personal todos without a due date as null', async () => {
        const store = createStore(`todo-personal-${crypto.randomUUID()}`, 'test-store');
        await set('todos', [{
            id: 'legacy-todo',
            title: 'Legacy task',
            note: null,
            createdAt: '2026-12-01T08:30:00.000Z',
            completedAt: null,
            favorite: false,
        }] as unknown as TodoItem[], store);
        const service = new TodoService(store);

        expect((await service.getTodos()).items[0]).toMatchObject({
            id: 'legacy-todo',
            dueDate: null,
        });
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