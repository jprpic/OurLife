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

    it('increments syncVersion once after a settled sync attempt', async () => {
        const engine = createEngine(createRpc());
        expect(engine.syncVersion()).toBe(0);

        await engine.processHousehold(scope);

        expect(engine.syncVersion()).toBe(1);
    });

    it('increments syncVersion even when the sync attempt fails', async () => {
        const engine = createEngine(createRpc({
            pullDelta: vi.fn(async () => {
                throw new Error('offline');
            }),
        }));

        await expect(engine.processHousehold(scope)).rejects.toThrow(
            'Some Household sync operations remain pending.',
        );

        expect(engine.syncVersion()).toBe(1);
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

    describe('synchronizing multiple Household contexts', () => {
        const otherScope: SyncScope = { accountId: 'account-1', householdId: 'household-2' };

        function createRepository(): HouseholdSyncRepository {
            return new HouseholdSyncRepository(`sync-test-${crypto.randomUUID()}`);
        }

        function createEngineWith(
            rpc: HouseholdSyncRpcAdapter,
            repository: HouseholdSyncRepository,
        ): HouseholdSyncEngine {
            return new HouseholdSyncEngine(repository, rpc, { handleError: vi.fn() } as ErrorHandler);
        }

        function seedEntity(
            target: SyncScope,
            entityType: SyncEntityType,
            localId: string,
            fields: Record<string, unknown>,
        ) {
            return {
                key: JSON.stringify([target.accountId, target.householdId, entityType, localId]),
                scopeKey: JSON.stringify([target.accountId, target.householdId]),
                accountId: target.accountId,
                householdId: target.householdId,
                entityType,
                localId,
                externalId: null,
                serverRevision: null,
                fields,
                parentLocalId: null,
                parentExternalId: null,
                deletedLocally: false,
            };
        }

        function scopesUsed(rpc: HouseholdSyncRpcAdapter): SyncScope[] {
            return [
                ...(rpc.create as ReturnType<typeof vi.fn>).mock.calls,
                ...(rpc.patch as ReturnType<typeof vi.fn>).mock.calls,
                ...(rpc.delete as ReturnType<typeof vi.fn>).mock.calls,
                ...(rpc.pullDelta as ReturnType<typeof vi.fn>).mock.calls,
                ...(rpc.pullSnapshot as ReturnType<typeof vi.fn>).mock.calls,
            ].map((call) => call[0] as SyncScope);
        }

        it('performs no outbox or pull work for another scope and leaves its cursors untouched', async () => {
            const repository = createRepository();
            const rpc = createRpc();
            const engine = createEngineWith(rpc, repository);

            await repository.create(otherScope, seedEntity(otherScope, 'todo', 'other-todo', {
                title: 'Other Household work',
            }));
            await repository.reconcile(otherScope, 'todo', [], 7, false);

            await engine.processHousehold(scope);

            expect(rpc.create).not.toHaveBeenCalled();
            expect(rpc.delete).not.toHaveBeenCalled();
            expect(rpc.pullDelta).toHaveBeenCalledTimes(3);
            expect(scopesUsed(rpc).every((used) =>
                used.accountId === scope.accountId && used.householdId === scope.householdId,
            )).toBe(true);
            expect(await repository.getCursor(otherScope, 'todo')).toBe(7);
        });

        it('pushes a scoped outbox operation before the first pull for that scope', async () => {
            const repository = createRepository();
            const rpc = createRpc();
            const engine = createEngineWith(rpc, repository);

            await repository.create(scope, seedEntity(scope, 'todo', 'local-todo', {
                title: 'Unsent todo',
            }));

            await engine.processHousehold(scope);

            const createOrder = (rpc.create as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
            const pullOrder = (rpc.pullDelta as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
            expect(rpc.create).toHaveBeenCalledOnce();
            expect(createOrder).toBeLessThan(pullOrder);
        });

        it('keeps each entity stream cursor independent when one stream fails', async () => {
            const repository = createRepository();
            const rpc = createRpc({
                pullDelta: vi.fn(async (_scope, entityType, afterRevision) => {
                    if (entityType === 'todo') throw new Error('todo stream failed');
                    return {
                        status: 'ok' as const,
                        entityType,
                        entities: [],
                        highWaterRevision: afterRevision + 4,
                    };
                }),
            });
            const engine = createEngineWith(rpc, repository);

            await expect(engine.processHousehold(scope)).rejects.toThrow(
                'Some Household sync operations remain pending.',
            );

            expect(await repository.getCursor(scope, 'todo')).toBe(0);
            expect(await repository.getCursor(scope, 'todo_step')).toBe(4);
            expect(await repository.getCursor(scope, 'shopping_item')).toBe(4);
        });

        it('advances the cursors of two Households independently', async () => {
            const repository = createRepository();
            const rpc = createRpc({
                pullDelta: vi.fn(async (pullScope, entityType) => ({
                    status: 'ok' as const,
                    entityType,
                    entities: [],
                    highWaterRevision: pullScope.householdId === scope.householdId ? 5 : 9,
                })),
            });
            const engine = createEngineWith(rpc, repository);

            await engine.processHousehold(scope);
            expect(await repository.getCursor(scope, 'todo')).toBe(5);
            expect(await repository.getCursor(otherScope, 'todo')).toBe(0);

            await engine.processHousehold(otherScope);
            expect(await repository.getCursor(otherScope, 'todo')).toBe(9);
            expect(await repository.getCursor(scope, 'todo')).toBe(5);
            expect(await repository.getCursor(otherScope, 'todo_step')).toBe(9);
        });

        it('schedules processing for the mutated scope only', async () => {
            const rpc = createRpc();
            const engine = createEngine(rpc);

            const todo = await engine.create(scope, 'todo', {
                title: 'Scope-local todo',
                note: null,
                createdAt: '2026-12-08T10:00:00.000Z',
                completedAt: null,
                favorite: false,
            });
            await vi.waitFor(() => expect(rpc.pullDelta).toHaveBeenCalled());

            await engine.patch(scope, 'todo', todo.localId, 'title', 'Edited title');
            await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalled());

            await engine.delete(scope, 'todo', todo.localId);
            await vi.waitFor(() => expect(rpc.delete).toHaveBeenCalled());

            expect(scopesUsed(rpc).every((used) =>
                used.accountId === scope.accountId && used.householdId === scope.householdId,
            )).toBe(true);
        });

        it('serializes concurrent processing of one scope but runs different scopes independently', async () => {
            let blockedFirstTodoPull = false;
            let releaseTodoPull: (() => void) | undefined;
            const rpc = createRpc({
                pullDelta: vi.fn(async (_scope, entityType, afterRevision) => {
                    if (entityType === 'todo' && !blockedFirstTodoPull) {
                        blockedFirstTodoPull = true;
                        await new Promise<void>((resolve) => { releaseTodoPull = resolve; });
                    }
                    return {
                        status: 'ok' as const,
                        entityType,
                        entities: [],
                        highWaterRevision: afterRevision,
                    };
                }),
            });
            const engine = createEngine(rpc);

            const first = engine.processHousehold(scope);
            const second = engine.processHousehold(scope);
            await vi.waitFor(() => expect(rpc.pullDelta).toHaveBeenCalledTimes(1));

            releaseTodoPull!();
            await Promise.all([first, second]);

            expect(rpc.pullDelta).toHaveBeenCalledTimes(6);
        });

        it('runs processing for two different scopes without waiting for each other', async () => {
            const releases = new Map<string, () => void>();
            const rpc = createRpc({
                pullDelta: vi.fn((pullScope, entityType) => entityType === 'todo'
                    ? new Promise((resolve) => {
                        releases.set(pullScope.householdId, () => resolve({
                            status: 'ok',
                            entityType,
                            entities: [],
                            highWaterRevision: 0,
                        }));
                    })
                    : Promise.resolve({ status: 'ok', entityType, entities: [], highWaterRevision: 0 })),
            });
            const engine = createEngine(rpc);

            const first = engine.processHousehold(scope);
            const second = engine.processHousehold(otherScope);

            await vi.waitFor(() => expect(releases.size).toBe(2));
            releases.forEach((release) => release());
            await Promise.all([first, second]);
        });
    });

    describe('stale-device reconciliation', () => {
        const staleScope: SyncScope = { accountId: 'stale-account', householdId: 'stale-household' };
        const isolatedScope: SyncScope = { accountId: 'stale-account', householdId: 'stale-household-2' };

        function createRepository(): HouseholdSyncRepository {
            return new HouseholdSyncRepository(`sync-test-${crypto.randomUUID()}`);
        }

        function createEngineWith(
            rpc: HouseholdSyncRpcAdapter,
            repository: HouseholdSyncRepository,
        ): HouseholdSyncEngine {
            return new HouseholdSyncEngine(repository, rpc, { handleError: vi.fn() } as ErrorHandler);
        }

        function fieldsFor(title: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
            return {
                title,
                note: null,
                createdAt: '2026-12-08T10:00:00.000Z',
                completedAt: null,
                favorite: false,
                ...overrides,
            };
        }

        function seedEntity(
            target: SyncScope,
            entityType: SyncEntityType,
            localId: string,
            fields: Record<string, unknown>,
        ) {
            return {
                key: JSON.stringify([target.accountId, target.householdId, entityType, localId]),
                scopeKey: JSON.stringify([target.accountId, target.householdId]),
                accountId: target.accountId,
                householdId: target.householdId,
                entityType,
                localId,
                externalId: null,
                serverRevision: null,
                fields,
                parentLocalId: null,
                parentExternalId: null,
                deletedLocally: false,
            };
        }

        async function seedConfirmed(
            repository: HouseholdSyncRepository,
            target: SyncScope,
            entityType: SyncEntityType,
            localId: string,
            externalId: string,
            fields: Record<string, unknown>,
            revision: number,
        ): Promise<void> {
            await repository.create(target, seedEntity(target, entityType, localId, fields));
            const createOperation = (await repository.listOutbox(target))
                .find((operation) => operation.localId === localId && operation.kind === 'create');
            if (!createOperation) throw new Error('Missing seeded create operation.');
            await repository.markCreateSubmitted(target, createOperation);
            await repository.acknowledgeCreate(
                target,
                localId,
                entityType,
                createRemote(entityType, externalId, fields, revision),
            );
        }

        it('pushes unsent creates and field edits before pulling a full snapshot', async () => {
            const repository = createRepository();
            await seedConfirmed(
                repository,
                staleScope,
                'todo',
                'confirmed-todo',
                'external-confirmed',
                fieldsFor('Confirmed title'),
                3,
            );
            await repository.patch(staleScope, 'todo', 'confirmed-todo', 'title', 'Unsent edit');
            await repository.create(staleScope, seedEntity(staleScope, 'todo', 'unsent-todo', fieldsFor('Unsent todo')));
            const rpc = createRpc({
                create: vi.fn(async () => { throw new Error('offline'); }),
                patch: vi.fn(async () => { throw new Error('offline'); }),
                pullDelta: vi.fn(async (_pullScope, entityType, afterRevision) => entityType === 'todo'
                    ? { status: 'cursor_expired', entityType, entities: [], highWaterRevision: 9 }
                    : { status: 'ok', entityType, entities: [], highWaterRevision: afterRevision }),
                pullSnapshot: vi.fn(async (_pullScope, entityType) => ({
                    status: 'ok',
                    entityType,
                    entities: [],
                    highWaterRevision: 9,
                })),
            });
            const engine = createEngineWith(rpc, repository);

            await expect(engine.processHousehold(staleScope)).rejects.toThrow(
                'Some Household sync operations remain pending.',
            );

            const createOrder = (rpc.create as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
            const patchOrder = (rpc.patch as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
            const snapshotOrder = (rpc.pullSnapshot as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
            expect(createOrder).toBeLessThan(snapshotOrder);
            expect(patchOrder).toBeLessThan(snapshotOrder);
            expect(rpc.pullSnapshot).toHaveBeenCalledWith(staleScope, 'todo');
            expect(await repository.getCursor(staleScope, 'todo')).toBe(9);
        });

        it('retains an unsent create through a full snapshot and acknowledges it afterwards', async () => {
            const repository = createRepository();
            let releaseCreate: ((remote: SyncRemoteEntity) => void) | undefined;
            const rpc = createRpc({
                create: vi.fn((_pullScope, entity) => new Promise<SyncRemoteEntity>((resolve) => {
                    releaseCreate = () => resolve(
                        createRemote(entity.entityType, 'external-unsent', entity.fields, 4),
                    );
                })),
            });
            const engine = createEngineWith(rpc, repository);
            await repository.create(staleScope, seedEntity(staleScope, 'todo', 'unsent-todo', fieldsFor('Unsent')));

            const run = engine.processHousehold(staleScope);
            await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledOnce());
            await repository.reconcile(staleScope, 'todo', [], 6, true);

            expect(await engine.read(staleScope, 'todo')).toMatchObject([{
                localId: 'unsent-todo',
                externalId: null,
                syncStatus: 'pending',
            }]);
            expect(await repository.getCursor(staleScope, 'todo')).toBe(6);

            releaseCreate!();
            await run;

            expect(await engine.read(staleScope, 'todo')).toMatchObject([{
                localId: 'unsent-todo',
                externalId: 'external-unsent',
                syncStatus: 'synced',
            }]);
        });

        it('applies snapshot values to non-pending fields and replaces the revision', async () => {
            const repository = createRepository();
            await seedConfirmed(
                repository,
                staleScope,
                'todo',
                'confirmed-todo',
                'external-confirmed',
                fieldsFor('Remote title'),
                3,
            );
            await repository.patch(staleScope, 'todo', 'confirmed-todo', 'title', 'Pending local title');
            const rpc = createRpc({
                patch: vi.fn(async () => { throw new Error('offline'); }),
                pullDelta: vi.fn(async (_pullScope, entityType, afterRevision) => entityType === 'todo'
                    ? { status: 'cursor_expired', entityType, entities: [], highWaterRevision: 10 }
                    : { status: 'ok', entityType, entities: [], highWaterRevision: afterRevision }),
                pullSnapshot: vi.fn(async (_pullScope, entityType) => ({
                    status: 'ok',
                    entityType,
                    entities: entityType === 'todo'
                        ? [createRemote(
                            'todo',
                            'external-confirmed',
                            fieldsFor('Remote title', { note: 'Remote note', favorite: true }),
                            10,
                        )]
                        : [],
                    highWaterRevision: 10,
                })),
            });
            const engine = createEngineWith(rpc, repository);

            await expect(engine.processHousehold(staleScope)).rejects.toThrow(
                'Some Household sync operations remain pending.',
            );

            const [todo] = await engine.read(staleScope, 'todo');
            expect(todo.fields).toMatchObject({
                title: 'Pending local title',
                note: 'Remote note',
                favorite: true,
            });
            expect(todo.serverRevision).toBe(10);
            expect(todo.pendingFields).toContain('title');
            expect(await repository.getCursor(staleScope, 'todo')).toBe(10);
        });

        it('removes confirmed records absent from the snapshot together with their outbox work', async () => {
            const repository = createRepository();
            await seedConfirmed(
                repository,
                staleScope,
                'todo',
                'confirmed-todo',
                'external-confirmed',
                fieldsFor('Remote title'),
                3,
            );
            await repository.patch(staleScope, 'todo', 'confirmed-todo', 'title', 'Unsent edit');
            let todoPulls = 0;
            const rpc = createRpc({
                patch: vi.fn(async () => { throw new Error('offline'); }),
                pullDelta: vi.fn(async (_pullScope, entityType, afterRevision) => {
                    if (entityType !== 'todo') {
                        return { status: 'ok' as const, entityType, entities: [], highWaterRevision: afterRevision };
                    }
                    todoPulls++;
                    return todoPulls === 1
                        ? { status: 'cursor_expired' as const, entityType, entities: [], highWaterRevision: 12 }
                        : { status: 'ok' as const, entityType, entities: [], highWaterRevision: 12 };
                }),
                pullSnapshot: vi.fn(async (_pullScope, entityType) => ({
                    status: 'ok' as const,
                    entityType,
                    entities: [],
                    highWaterRevision: 12,
                })),
            });
            const engine = createEngineWith(rpc, repository);

            await expect(engine.processHousehold(staleScope)).rejects.toThrow(
                'Some Household sync operations remain pending.',
            );

            expect(await engine.read(staleScope, 'todo')).toEqual([]);
            expect(await repository.listOutbox(staleScope)).toEqual([]);

            (rpc.patch as ReturnType<typeof vi.fn>).mockClear();
            await engine.processHousehold(staleScope);

            expect(rpc.patch).not.toHaveBeenCalled();
        });

        it('commits the snapshot high-water revision and requests the next delta from it', async () => {
            const repository = createRepository();
            const rpc = createRpc({
                pullDelta: vi.fn(async (_pullScope, entityType, afterRevision) =>
                    entityType === 'todo' && afterRevision < 9
                        ? { status: 'cursor_expired' as const, entityType, entities: [], highWaterRevision: 9 }
                        : { status: 'ok' as const, entityType, entities: [], highWaterRevision: afterRevision }),
                pullSnapshot: vi.fn(async (_pullScope, entityType) => ({
                    status: 'ok' as const,
                    entityType,
                    entities: [],
                    highWaterRevision: 9,
                })),
            });
            const engine = createEngineWith(rpc, repository);

            await engine.processHousehold(staleScope);
            expect(await repository.getCursor(staleScope, 'todo')).toBe(9);

            await engine.processHousehold(staleScope);
            expect(rpc.pullDelta).toHaveBeenCalledWith(staleScope, 'todo', 9);
        });

        it('leaves the stream cursor unchanged when the full snapshot pull fails', async () => {
            const repository = createRepository();
            const rpc = createRpc({
                pullDelta: vi.fn(async (_pullScope, entityType, afterRevision) => entityType === 'todo'
                    ? { status: 'cursor_expired' as const, entityType, entities: [], highWaterRevision: 5 }
                    : { status: 'ok' as const, entityType, entities: [], highWaterRevision: afterRevision + 4 }),
                pullSnapshot: vi.fn(async (_pullScope, entityType) => {
                    if (entityType === 'todo') throw new Error('snapshot failed');
                    return { status: 'ok' as const, entityType, entities: [], highWaterRevision: 4 };
                }),
            });
            const engine = createEngineWith(rpc, repository);

            await expect(engine.processHousehold(staleScope)).rejects.toThrow(
                'Some Household sync operations remain pending.',
            );

            expect(await repository.getCursor(staleScope, 'todo')).toBe(0);
            expect(await repository.getCursor(staleScope, 'todo_step')).toBe(4);
            expect(await repository.getCursor(staleScope, 'shopping_item')).toBe(4);
        });

        it('merges a snapshot-imported duplicate into the acknowledged create', async () => {
            const repository = createRepository();
            let releaseCreate: ((remote: SyncRemoteEntity) => void) | undefined;
            const rpc = createRpc({
                create: vi.fn((_pullScope, entity) => new Promise<SyncRemoteEntity>((resolve) => {
                    releaseCreate = () => resolve(
                        createRemote(entity.entityType, 'external-shared', entity.fields, 2),
                    );
                })),
            });
            const engine = createEngineWith(rpc, repository);

            await repository.create(
                staleScope,
                seedEntity(staleScope, 'todo', 'acknowledged-todo', fieldsFor('Local title')),
            );
            const run = engine.processHousehold(staleScope);
            await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledOnce());
            await repository.patch(staleScope, 'todo', 'acknowledged-todo', 'title', 'Local pending title');
            await repository.reconcile(staleScope, 'todo', [
                createRemote('todo', 'external-shared', fieldsFor('Server title', { note: 'Server note' }), 5),
            ], 5, true);
            expect(await repository.read(staleScope, 'todo')).toHaveLength(2);

            releaseCreate!();
            await run;

            const todos = await repository.read(staleScope, 'todo');
            expect(todos).toHaveLength(1);
            expect(todos[0]).toMatchObject({
                localId: 'acknowledged-todo',
                externalId: 'external-shared',
                serverRevision: 5,
                fields: { title: 'Local pending title', note: 'Server note' },
            });
            expect(todos[0].pendingFields).toContain('title');
        });

        it('moves a duplicate pending edit onto the survivor and keeps the later edit', async () => {
            const repository = createRepository();
            let releaseCreate: ((remote: SyncRemoteEntity) => void) | undefined;
            const rpc = createRpc({
                create: vi.fn((_pullScope, entity) => new Promise<SyncRemoteEntity>((resolve) => {
                    releaseCreate = () => resolve(
                        createRemote(entity.entityType, 'external-shared', entity.fields, 2),
                    );
                })),
            });
            const engine = createEngineWith(rpc, repository);

            await repository.create(
                staleScope,
                seedEntity(staleScope, 'todo', 'acknowledged-todo', fieldsFor('Local title')),
            );
            const run = engine.processHousehold(staleScope);
            await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledOnce());
            await repository.patch(staleScope, 'todo', 'acknowledged-todo', 'title', 'Earlier pending title');
            await repository.reconcile(staleScope, 'todo', [
                createRemote('todo', 'external-shared', fieldsFor('Server title'), 5),
            ], 5, true);
            const duplicate = (await repository.read(staleScope, 'todo'))
                .find((entity) => entity.localId !== 'acknowledged-todo');
            expect(duplicate).toBeDefined();
            await repository.patch(staleScope, 'todo', duplicate!.localId, 'title', 'Later pending title');

            releaseCreate!();
            await run;

            const todos = await repository.read(staleScope, 'todo');
            expect(todos).toHaveLength(1);
            expect(todos[0].localId).toBe('acknowledged-todo');
            expect(todos[0].fields['title']).toBe('Later pending title');
            const patches = (await repository.listOutbox(staleScope))
                .filter((operation) => operation.kind === 'patch');
            expect(patches).toHaveLength(1);
            expect(patches[0]).toMatchObject({
                localId: 'acknowledged-todo',
                field: 'title',
                value: 'Later pending title',
            });
        });

        it('transfers a duplicate delete intent and sends the delete after acknowledgment', async () => {
            const repository = createRepository();
            await seedConfirmed(
                repository,
                staleScope,
                'todo',
                'duplicate-todo',
                'external-shared',
                fieldsFor('Server title'),
                4,
            );
            await repository.delete(staleScope, 'todo', 'duplicate-todo');
            await repository.create(
                staleScope,
                seedEntity(staleScope, 'todo', 'acknowledged-todo', fieldsFor('Local title')),
            );
            const rpc = createRpc({
                create: vi.fn(async (_pullScope, entity) => createRemote(
                    entity.entityType,
                    'external-shared',
                    entity.fields,
                    1,
                )),
            });
            const engine = createEngineWith(rpc, repository);

            await engine.processHousehold(staleScope);

            expect(await repository.read(staleScope, 'todo')).toEqual([]);
            expect(rpc.delete).not.toHaveBeenCalled();
            expect(await repository.getEntity(staleScope, 'todo', 'acknowledged-todo')).toMatchObject({
                externalId: 'external-shared',
                deletedLocally: true,
            });

            await engine.processHousehold(staleScope);

            expect(rpc.delete).toHaveBeenCalledWith(staleScope, 'todo', 'external-shared');
            expect(await repository.read(staleScope, 'todo')).toEqual([]);
            expect(await repository.listOutbox(staleScope)).toEqual([]);
        });

        it('keeps snapshot absence and duplicate merging isolated to the reconciled scope', async () => {
            const repository = createRepository();
            await seedConfirmed(
                repository,
                isolatedScope,
                'todo',
                'other-todo',
                'external-shared',
                fieldsFor('Other title'),
                6,
            );
            await repository.patch(isolatedScope, 'todo', 'other-todo', 'title', 'Other pending edit');
            await repository.reconcile(isolatedScope, 'todo', [], 7, false);
            let releaseCreate: ((remote: SyncRemoteEntity) => void) | undefined;
            const rpc = createRpc({
                create: vi.fn((_pullScope, entity) => new Promise<SyncRemoteEntity>((resolve) => {
                    releaseCreate = () => resolve(
                        createRemote(entity.entityType, 'external-shared', entity.fields, 2),
                    );
                })),
            });
            const engine = createEngineWith(rpc, repository);

            await repository.create(
                staleScope,
                seedEntity(staleScope, 'todo', 'acknowledged-todo', fieldsFor('Local title')),
            );
            const run = engine.processHousehold(staleScope);
            await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledOnce());
            await repository.reconcile(staleScope, 'todo', [
                createRemote('todo', 'external-shared', fieldsFor('Server title'), 5),
            ], 5, true);

            releaseCreate!();
            await run;

            const other = await repository.read(isolatedScope, 'todo');
            expect(other).toHaveLength(1);
            expect(other[0]).toMatchObject({
                localId: 'other-todo',
                externalId: 'external-shared',
                fields: { title: 'Other pending edit' },
            });
            expect(other[0].pendingFields).toContain('title');
            expect(await repository.getCursor(isolatedScope, 'todo')).toBe(7);
        });

        it('reconciles the same full snapshot idempotently', async () => {
            const repository = createRepository();
            await seedConfirmed(
                repository,
                staleScope,
                'todo',
                'confirmed-todo',
                'external-confirmed',
                fieldsFor('Remote title'),
                3,
            );
            await repository.patch(staleScope, 'todo', 'confirmed-todo', 'title', 'Pending local title');
            const snapshot = [
                createRemote('todo', 'external-confirmed', fieldsFor('Remote title', { note: 'Remote note' }), 10),
            ];

            await repository.reconcile(staleScope, 'todo', snapshot, 10, true);
            const first = await repository.read(staleScope, 'todo');
            await repository.reconcile(staleScope, 'todo', snapshot, 10, true);
            const second = await repository.read(staleScope, 'todo');

            expect(second).toEqual(first);
            expect(first).toMatchObject([{
                fields: { title: 'Pending local title', note: 'Remote note' },
                serverRevision: 10,
            }]);
        });
    });
});
