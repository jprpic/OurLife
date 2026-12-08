import 'fake-indexeddb/auto';

import { ErrorHandler } from '@angular/core';
import { createStore, set } from 'idb-keyval';
import { describe, expect, it, vi } from 'vitest';

import {
    HouseholdSyncEngine,
    HouseholdSyncRepository,
    HouseholdSyncRpcAdapter,
    SyncEntityType,
    SyncRemoteEntity,
    SyncScope,
} from './household-sync-engine';

const scope: SyncScope = { accountId: 'account-1', householdId: 'household-1' };

function createEngine(rpc: HouseholdSyncRpcAdapter): HouseholdSyncEngine {
    return new HouseholdSyncEngine(
        new HouseholdSyncRepository(`sync-test-${crypto.randomUUID()}`),
        rpc,
        { handleError: vi.fn() } as ErrorHandler,
    );
}

function createRemote(
    entityType: SyncEntityType,
    entityId: string,
    fields: Record<string, unknown>,
    revision = 1,
): SyncRemoteEntity {
    return {
        entityType,
        entityId,
        serverRevision: revision,
        deletedAt: null,
        fields,
    };
}

function createRpc(
    overrides: Partial<HouseholdSyncRpcAdapter> = {},
): HouseholdSyncRpcAdapter {
    return {
        create: vi.fn(async (_scope, entity) => createRemote(entity.entityType, `external-${entity.localId}`, entity.fields)),
        patch: vi.fn(async () => ({ serverRevision: 2 })),
        delete: vi.fn(async () => ({ serverRevision: 3 })),
        pullDelta: vi.fn(async (_scope, entityType, afterRevision) => ({
            status: 'ok',
            entityType,
            entities: [],
            highWaterRevision: afterRevision,
        })),
        pullSnapshot: vi.fn(async (_scope, entityType) => ({
            status: 'ok',
            entityType,
            entities: [],
            highWaterRevision: 0,
        })),
        ...overrides,
    };
}

describe('HouseholdSyncEngine', () => {
    it('returns a local create immediately and sends its patch only after create acknowledgment', async () => {
        let releaseCreate: ((entity: SyncRemoteEntity) => void) | undefined;
        const rpc = createRpc({
            create: vi.fn((_scope, entity) => new Promise((resolve) => {
                releaseCreate = () => resolve(createRemote(entity.entityType, 'external-todo-1', entity.fields));
            })),
        });
        const engine = createEngine(rpc);

        const created = await engine.create(scope, 'todo', {
            title: 'Initial title',
            note: null,
            createdAt: '2026-12-08T10:00:00.000Z',
            completedAt: null,
            favorite: false,
        });
        await engine.patch(scope, 'todo', created.localId, 'title', 'Edited title');

        expect((await engine.read(scope, 'todo')).map((entity) => entity.fields['title']))
            .toEqual(['Edited title']);
        expect(rpc.patch).not.toHaveBeenCalled();

        releaseCreate!(createRemote('todo', 'external-todo-1', {
            title: 'Initial title',
            note: null,
            createdAt: '2026-12-08T10:00:00.000Z',
            completedAt: null,
            favorite: false,
        }));
        await engine.processHousehold(scope);

        expect(rpc.create).toHaveBeenCalledOnce();
        expect(rpc.patch).toHaveBeenCalledWith(
            scope,
            'todo',
            'external-todo-1',
            'title',
            'Edited title',
        );
    });

    it('retries a create with the same operation id after its first request fails', async () => {
        let createCount = 0;
        const operationIds: string[] = [];
        const rpc = createRpc({
            create: vi.fn(async (_scope, entity, _parent, operationId) => {
                createCount++;
                operationIds.push(operationId);
                if (createCount === 1) throw new Error('offline');
                return createRemote(entity.entityType, 'external-todo-1', entity.fields);
            }),
        });
        const engine = createEngine(rpc);
        await engine.create(scope, 'todo', {
            title: 'Retry me',
            note: null,
            createdAt: '2026-12-08T10:00:00.000Z',
            completedAt: null,
            favorite: false,
        });

        await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledOnce());
        await engine.processHousehold(scope);

        expect(rpc.create).toHaveBeenCalledTimes(2);
        expect(operationIds[1]).toBe(operationIds[0]);
    });

    it('coalesces repeated field edits and retains newer edits across an acknowledgment', async () => {
        let releasePatch: (() => void) | undefined;
        let firstPatch = true;
        const patchCalls: Array<[string, unknown]> = [];
        const rpc = createRpc({
            create: vi.fn(async (_scope, entity) => createRemote(entity.entityType, 'external-todo-1', entity.fields)),
            patch: vi.fn(async (_scope, _type, _id, field, value) => {
                patchCalls.push([field, value]);
                if (firstPatch) {
                    firstPatch = false;
                    await new Promise<void>((resolve) => { releasePatch = resolve; });
                }
                return { serverRevision: patchCalls.length + 1 };
            }),
        });
        const engine = createEngine(rpc);
        const todo = await engine.create(scope, 'todo', {
            title: 'Original',
            note: null,
            createdAt: '2026-12-08T10:00:00.000Z',
            completedAt: null,
            favorite: false,
        });
        await engine.processHousehold(scope);

        await engine.patch(scope, 'todo', todo.localId, 'title', 'Intermediate');
        await vi.waitFor(() => expect(releasePatch).toBeDefined());
        await engine.patch(scope, 'todo', todo.localId, 'title', 'Latest');
        await engine.patch(scope, 'todo', todo.localId, 'favorite', true);
        releasePatch!();
        await engine.processHousehold(scope);

        expect(patchCalls).toContainEqual(['title', 'Latest']);
        expect(patchCalls).toContainEqual(['favorite', true]);
        expect((await engine.read(scope, 'todo'))[0].fields).toMatchObject({
            title: 'Latest',
            favorite: true,
        });
    });

    it('keeps a field edit made while the matching operation is in flight', async () => {
        let releasePatch: (() => void) | undefined;
        let isFirstPatch = true;
        const rpc = createRpc({
            create: vi.fn(async (_scope, entity) => createRemote(entity.entityType, 'external-todo-1', entity.fields)),
            patch: vi.fn(async () => {
                if (isFirstPatch) {
                    isFirstPatch = false;
                    await new Promise<void>((resolve) => { releasePatch = resolve; });
                }
                return { serverRevision: 2 };
            }),
        });
        const engine = createEngine(rpc);
        const todo = await engine.create(scope, 'todo', {
            title: 'Original',
            note: null,
            createdAt: '2026-12-08T10:00:00.000Z',
            completedAt: null,
            favorite: false,
        });

        await vi.waitFor(async () => {
            expect((await engine.read(scope, 'todo'))[0]?.externalId).toBe('external-todo-1');
        });
        await engine.patch(scope, 'todo', todo.localId, 'title', 'Intermediate');
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalledOnce());
        expect(releasePatch).toBeDefined();
        await engine.patch(scope, 'todo', todo.localId, 'title', 'Newest');
        releasePatch!();
        await engine.processHousehold(scope);

        expect(rpc.patch).toHaveBeenLastCalledWith(scope, 'todo', 'external-todo-1', 'title', 'Newest');
    });

    it('cancels a local create deleted before submission without sending an RPC', async () => {
        let releaseParentCreate: ((entity: SyncRemoteEntity) => void) | undefined;
        const rpc = createRpc({
            create: vi.fn((_scope, entity) => {
                if (entity.entityType === 'todo') {
                    return new Promise((resolve) => {
                        releaseParentCreate = () => resolve(createRemote('todo', 'external-todo-1', entity.fields));
                    });
                }
                return Promise.resolve(createRemote(entity.entityType, `external-${entity.localId}`, entity.fields));
            }),
        });
        const engine = createEngine(rpc);
        const todo = await engine.create(scope, 'todo', {
            title: 'Parent',
            note: null,
            createdAt: '2026-12-08T10:00:00.000Z',
            completedAt: null,
            favorite: false,
        });
        await vi.waitFor(() => expect(releaseParentCreate).toBeDefined());
        const step = await engine.create(scope, 'todo_step', {
            title: 'Temporary step',
            completed: false,
            position: 0,
        }, todo.localId);
        await engine.delete(scope, 'todo_step', step.localId);
        releaseParentCreate!(createRemote('todo', 'external-todo-1', todo.fields));
        await engine.processHousehold(scope);

        expect(await engine.read(scope, 'todo_step')).toEqual([]);
        expect(rpc.create).toHaveBeenCalledOnce();
        expect(rpc.delete).not.toHaveBeenCalled();
    });

    it('sends an already-submitted create to completion before its local delete', async () => {
        let releaseCreate: ((entity: SyncRemoteEntity) => void) | undefined;
        const rpc = createRpc({
            create: vi.fn((_scope, entity) => new Promise((resolve) => {
                releaseCreate = () => resolve(createRemote(entity.entityType, 'external-todo-1', entity.fields));
            })),
        });
        const engine = createEngine(rpc);
        const todo = await engine.create(scope, 'todo', {
            title: 'Delete after submit',
            note: null,
            createdAt: '2026-12-08T10:00:00.000Z',
            completedAt: null,
            favorite: false,
        });
        await vi.waitFor(() => expect(releaseCreate).toBeDefined());
        await engine.delete(scope, 'todo', todo.localId);
        releaseCreate!(createRemote('todo', 'external-todo-1', todo.fields));
        await engine.processHousehold(scope);

        expect(rpc.create).toHaveBeenCalledOnce();
        expect(rpc.delete).toHaveBeenCalledWith(scope, 'todo', 'external-todo-1');
        expect(await engine.read(scope, 'todo')).toEqual([]);
    });

    it('applies remote tombstones even when a local field edit is pending', async () => {
        const remoteTodo = createRemote('todo', 'external-todo-1', {
            title: 'Shared title',
            note: null,
            createdAt: '2026-12-08T10:00:00.000Z',
            completedAt: null,
            favorite: false,
        });
        let pullEntities: SyncRemoteEntity[] = [];
        const rpc = createRpc({
            create: vi.fn(async (_scope, entity) => createRemote(entity.entityType, 'external-todo-1', entity.fields)),
            pullDelta: vi.fn(async (_scope, entityType, afterRevision) => ({
                status: 'ok',
                entityType,
                entities: entityType === 'todo' ? pullEntities : [],
                highWaterRevision: afterRevision + 1,
            })),
        });
        const engine = createEngine(rpc);

        const created = await engine.create(scope, 'todo', remoteTodo.fields);
        await engine.processHousehold(scope);
        expect((await engine.read(scope, 'todo'))[0]?.externalId).toBe('external-todo-1');
        (rpc.patch as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('offline'));
        pullEntities = [{
            ...remoteTodo,
            deletedAt: '2026-12-08T11:00:00.000Z',
            serverRevision: 10,
            fields: null,
        }];
        await engine.patch(scope, 'todo', created.localId, 'title', 'Offline title');
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalled());
        await vi.waitFor(() => expect(rpc.pullDelta).toHaveBeenCalledWith(scope, 'todo', 1));

        expect(await engine.read(scope, 'todo')).toEqual([]);
    });

    it('reconciles an expired cursor with a full snapshot while preserving local pending fields', async () => {
        let todoPulls = 0;
        const rpc = createRpc({
            pullDelta: vi.fn(async (_scope, entityType, afterRevision) => {
                if (entityType !== 'todo') {
                    return { status: 'ok', entityType, entities: [], highWaterRevision: afterRevision };
                }
                todoPulls++;
                return todoPulls === 1
                    ? {
                        status: 'ok',
                        entityType,
                        entities: [createRemote('todo', 'external-todo-1', {
                            title: 'Remote title',
                            note: null,
                            createdAt: '2026-12-08T10:00:00.000Z',
                            completedAt: null,
                            favorite: false,
                        }, 1)],
                        highWaterRevision: 1,
                    }
                    : {
                        status: 'cursor_expired',
                        entityType,
                        entities: [],
                        highWaterRevision: 10,
                    };
            }),
            pullSnapshot: vi.fn(async (_scope, entityType) => ({
                status: 'ok',
                entityType,
                entities: entityType === 'todo'
                    ? [createRemote('todo', 'external-todo-1', {
                        title: 'Remote title',
                        note: 'Remote note',
                        createdAt: '2026-12-08T10:00:00.000Z',
                        completedAt: null,
                        favorite: false,
                    }, 10)]
                    : [],
                highWaterRevision: 10,
            })),
            patch: vi.fn(async () => { throw new Error('offline'); }),
        });
        const engine = createEngine(rpc);
        await engine.processHousehold(scope);
        const todo = (await engine.read(scope, 'todo'))[0];
        await engine.patch(scope, 'todo', todo.localId, 'title', 'Pending local title');
        await engine.processHousehold(scope).catch(() => undefined);

        expect((await engine.read(scope, 'todo'))[0].fields).toMatchObject({
            title: 'Pending local title',
            note: 'Remote note',
        });
        expect(rpc.pullSnapshot).toHaveBeenCalledWith(scope, 'todo');
    });

    it('keeps entity records isolated by account and Household', async () => {
        const engine = createEngine(createRpc());

        await engine.create(scope, 'todo', {
            title: 'Private to one scope',
            note: null,
            createdAt: '2026-12-08T10:00:00.000Z',
            completedAt: null,
            favorite: false,
        });

        expect(await engine.read({ accountId: 'account-2', householdId: 'household-1' }, 'todo')).toEqual([]);
        expect(await engine.read({ accountId: 'account-1', householdId: 'household-2' }, 'todo')).toEqual([]);
    });

    it('does not advance a stream cursor when reconciliation fails', async () => {
        let todoPulls = 0;
        const rpc = createRpc({
            pullDelta: vi.fn(async (_scope, entityType, afterRevision) => {
                if (entityType !== 'todo') {
                    return { status: 'ok', entityType, entities: [], highWaterRevision: afterRevision };
                }
                todoPulls++;
                return todoPulls === 1
                    ? {
                        status: 'ok',
                        entityType,
                        entities: [createRemote('todo', 'external-invalid', {
                            title: () => 'not cloneable',
                        }, 5)],
                        highWaterRevision: 5,
                    }
                    : { status: 'ok', entityType, entities: [], highWaterRevision: 5 };
            }),
        });
        const engine = createEngine(rpc);

        await expect(engine.processHousehold(scope)).rejects.toThrow(
            'Some Household sync operations remain pending.',
        );
        await engine.processHousehold(scope);

        expect(rpc.pullDelta).toHaveBeenNthCalledWith(1, scope, 'todo', 0);
        expect(rpc.pullDelta).toHaveBeenNthCalledWith(4, scope, 'todo', 0);
    });

    it('imports the account-scoped legacy Household cache as confirmed local records', async () => {
        const store = createStore('our-life-db', 'todo-store');
        const cachedAt = new Date().toISOString();
        await set('household:account-1:household-1:todos', {
            cachedAt,
            items: [{
                id: 'legacy-todo-id',
                title: 'Existing task',
                note: null,
                createdAt: '2026-12-04T12:00:00.000Z',
                completedAt: null,
                favorite: false,
            }],
        }, store);
        const engine = createEngine(createRpc());

        const todos = await engine.read(scope, 'todo');

        expect(todos).toMatchObject([{
            localId: 'legacy-todo-id',
            externalId: 'legacy-todo-id',
            serverRevision: null,
            fields: { title: 'Existing task' },
        }]);
    });
});
