import 'fake-indexeddb/auto';

import { ErrorHandler } from '@angular/core';
import { createStore, set } from 'idb-keyval';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    HouseholdSyncEngine,
    HouseholdSyncRepository,
    HouseholdSyncRpcAdapter,
    SupabaseHouseholdSyncRpcAdapter,
    SyncEntity,
    SyncEntityType,
    SyncPullResult,
    SyncRemoteEntity,
    SyncScope,
} from './household-sync-engine';
import { AuthService } from './auth.service';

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

describe('HouseholdSyncEngine', () => {
    it('returns a local create immediately and sends its patch only after create acknowledgment', async () => {
        let releaseCreate: ((entity: SyncRemoteEntity) => void) | undefined;
        const rpc = createRpc({
            create: vi.fn((_scope, entity) => new Promise<SyncRemoteEntity>((resolve) => {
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
                    return new Promise<SyncRemoteEntity>((resolve) => {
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
            create: vi.fn((_scope, entity) => new Promise<SyncRemoteEntity>((resolve) => {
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
                status: 'ok' as const,
                entityType,
                entities: entityType === 'todo' ? pullEntities : [],
                highWaterRevision: afterRevision + 1,
            })),
        });
        const engine = createEngine(rpc);

        const created = await engine.create(scope, 'todo', remoteTodo.fields as Record<string, unknown>);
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
                    return { status: 'ok' as const, entityType, entities: [], highWaterRevision: afterRevision };
                }
                todoPulls++;
                return todoPulls === 1
                    ? {
                        status: 'ok' as const,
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
                        status: 'cursor_expired' as const,
                        entityType,
                        entities: [],
                        highWaterRevision: 10,
                    };
            }),
            pullSnapshot: vi.fn(async (_scope, entityType) => ({
                status: 'ok' as const,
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
                    return { status: 'ok' as const, entityType, entities: [], highWaterRevision: afterRevision };
                }
                todoPulls++;
                return todoPulls === 1
                    ? {
                        status: 'ok' as const,
                        entityType,
                        entities: [createRemote('todo', 'external-invalid', {
                            title: () => 'not cloneable',
                        }, 5)],
                        highWaterRevision: 5,
                    }
                    : { status: 'ok' as const, entityType, entities: [], highWaterRevision: 5 };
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
        const legacyScope: SyncScope = { accountId: 'legacy-account', householdId: 'legacy-household' };
        const store = createStore('our-life-db', 'todo-store');
        const cachedAt = new Date().toISOString();
        await set(`household:${legacyScope.accountId}:${legacyScope.householdId}:todos`, {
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

        const todos = await engine.read(legacyScope, 'todo');

        expect(todos).toMatchObject([{
            localId: 'legacy-todo-id',
            externalId: 'legacy-todo-id',
            serverRevision: null,
            fields: { title: 'Existing task' },
        }]);
    });

    describe('created-at reconciliation', () => {
        const createdScope: SyncScope = { accountId: 'created-account', householdId: 'created-household' };

        function remoteTodo(createdAt: string, revision: number): SyncRemoteEntity {
            return createRemote('todo', 'external-todo', {
                title: 'Remote task',
                note: null,
                createdAt,
                completedAt: null,
                favorite: false,
            }, revision);
        }

        it('adopts a remote createdAt for a new entity and replaces it on an existing entity', async () => {
            const repository = new HouseholdSyncRepository(`sync-test-${crypto.randomUUID()}`);

            await repository.reconcile(createdScope, 'todo', [
                remoteTodo('2026-11-01T09:00:00.000Z', 1),
            ], 1, false);
            expect((await repository.read(createdScope, 'todo'))[0].fields['createdAt'])
                .toBe('2026-11-01T09:00:00.000Z');

            await repository.reconcile(createdScope, 'todo', [
                remoteTodo('2026-12-01T09:00:00.000Z', 2),
            ], 2, false);
            expect((await repository.read(createdScope, 'todo'))[0].fields['createdAt'])
                .toBe('2026-12-01T09:00:00.000Z');
        });

        it('leaves a pending local create createdAt untouched when a pull imports other rows', async () => {
            const repository = new HouseholdSyncRepository(`sync-test-${crypto.randomUUID()}`);
            const local: SyncEntity = {
                key: JSON.stringify([createdScope.accountId, createdScope.householdId, 'todo', 'local-todo']),
                scopeKey: JSON.stringify([createdScope.accountId, createdScope.householdId]),
                accountId: createdScope.accountId,
                householdId: createdScope.householdId,
                entityType: 'todo',
                localId: 'local-todo',
                externalId: null,
                serverRevision: null,
                fields: {
                    title: 'Local task',
                    note: null,
                    createdAt: '2026-12-08T10:00:00.000Z',
                    completedAt: null,
                    favorite: false,
                },
                parentLocalId: null,
                parentExternalId: null,
                deletedLocally: false,
            };
            await repository.create(createdScope, local);
            await repository.reconcile(createdScope, 'todo', [
                remoteTodo('2026-11-01T09:00:00.000Z', 1),
            ], 1, false);

            const entities = await repository.read(createdScope, 'todo');
            expect(entities.find((entity) => entity.localId === 'local-todo')?.fields['createdAt'])
                .toBe('2026-12-08T10:00:00.000Z');
            expect(entities.find((entity) => entity.externalId === 'external-todo')?.fields['createdAt'])
                .toBe('2026-11-01T09:00:00.000Z');
        });
    });

    describe('legacy import reconciliation', () => {
        function importScope(name: string): SyncScope {
            return { accountId: `import-account-${name}`, householdId: `import-household-${name}` };
        }

        function legacyTodo(id: string, title: string): Record<string, unknown> {
            return {
                id,
                title,
                note: null,
                createdAt: '2026-12-04T12:00:00.000Z',
                completedAt: null,
                favorite: false,
            };
        }

        function legacyFields(title: string): Record<string, unknown> {
            return {
                title,
                note: null,
                createdAt: '2026-12-04T12:00:00.000Z',
                completedAt: null,
                favorite: false,
            };
        }

        async function writeLegacyTodos(target: SyncScope, items: Record<string, unknown>[]): Promise<void> {
            await set(
                `household:${target.accountId}:${target.householdId}:todos`,
                { cachedAt: new Date().toISOString(), items },
                createStore('our-life-db', 'todo-store'),
            );
        }

        async function writeLegacySteps(
            target: SyncScope,
            todoId: string,
            items: Record<string, unknown>[],
        ): Promise<void> {
            await set(
                `household:${target.accountId}:${target.householdId}:todo-steps:${todoId}`,
                { cachedAt: new Date().toISOString(), items },
                createStore('our-life-db', 'todo-store'),
            );
        }

        function seedEntity(
            target: SyncScope,
            entityType: SyncEntityType,
            localId: string,
            fields: Record<string, unknown>,
            parentLocalId: string | null = null,
        ): SyncEntity {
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
                parentLocalId,
                parentExternalId: parentLocalId,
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
                createRemote(entityType, externalId, fields, 1),
            );
        }

        it('imports nothing once a pull has completed for that stream', async () => {
            const target = importScope('after-pull');
            await writeLegacyTodos(target, [legacyTodo('legacy-todo', 'Legacy task')]);
            const repository = new HouseholdSyncRepository(`sync-test-${crypto.randomUUID()}`);
            await repository.reconcile(target, 'todo', [], 5, false);
            const engine = new HouseholdSyncEngine(
                repository,
                createRpc(),
                { handleError: vi.fn() } as ErrorHandler,
            );

            expect(await engine.read(target, 'todo')).toEqual([]);
            expect(await repository.isLegacyImported(target, 'todo')).toBe(true);
        });

        it('drops a legacy identity that already exists and still imports its sibling', async () => {
            const target = importScope('dedupe');
            await writeLegacyTodos(target, [
                legacyTodo('shared-todo', 'Legacy shared'),
                legacyTodo('legacy-only', 'Legacy only'),
            ]);
            const repository = new HouseholdSyncRepository(`sync-test-${crypto.randomUUID()}`);
            await seedConfirmed(repository, target, 'todo', 'confirmed-todo', 'shared-todo', legacyFields('Confirmed shared'));
            const engine = new HouseholdSyncEngine(
                repository,
                createRpc(),
                { handleError: vi.fn() } as ErrorHandler,
            );

            const todos = await engine.read(target, 'todo');

            expect(todos).toHaveLength(2);
            expect(todos.map((entity) => entity.fields['title']).sort())
                .toEqual(['Confirmed shared', 'Legacy only']);
        });

        it('forces one full snapshot after an import and removes identities absent from it', async () => {
            const target = importScope('snapshot');
            await writeLegacyTodos(target, [
                legacyTodo('legacy-present', 'Present'),
                legacyTodo('legacy-absent', 'Absent'),
            ]);
            const rpc = createRpc({
                patch: vi.fn(async () => { throw new Error('offline'); }),
                pullSnapshot: vi.fn(async (_pullScope, entityType) => ({
                    status: 'ok' as const,
                    entityType,
                    entities: entityType === 'todo'
                        ? [createRemote('todo', 'legacy-present', legacyFields('Present'), 3)]
                        : [],
                    highWaterRevision: 3,
                })),
            });
            const repository = new HouseholdSyncRepository(`sync-test-${crypto.randomUUID()}`);
            const engine = new HouseholdSyncEngine(
                repository,
                rpc,
                { handleError: vi.fn() } as ErrorHandler,
            );

            expect((await engine.read(target, 'todo')).map((entity) => entity.externalId).sort())
                .toEqual(['legacy-absent', 'legacy-present']);
            await repository.patch(target, 'todo', 'legacy-absent', 'title', 'Unsent legacy edit');

            await expect(engine.processHousehold(target)).rejects.toThrow(
                'Some Household sync operations remain pending.',
            );

            expect(rpc.pullSnapshot).toHaveBeenCalledWith(target, 'todo');
            expect(rpc.pullDelta).not.toHaveBeenCalledWith(target, 'todo', 0);
            expect((await engine.read(target, 'todo')).map((entity) => entity.externalId))
                .toEqual(['legacy-present']);
            expect(await repository.listOutbox(target)).toEqual([]);
        });

        it('retries the required snapshot after a failed pull', async () => {
            const target = importScope('retry');
            await writeLegacyTodos(target, [legacyTodo('legacy-todo', 'Legacy task')]);
            let attempts = 0;
            const rpc = createRpc({
                pullSnapshot: vi.fn(async (_pullScope, entityType) => {
                    if (entityType === 'todo') {
                        attempts++;
                        if (attempts === 1) throw new Error('offline');
                    }
                    return {
                        status: 'ok' as const,
                        entityType,
                        entities: [],
                        highWaterRevision: 2,
                    };
                }),
            });
            const repository = new HouseholdSyncRepository(`sync-test-${crypto.randomUUID()}`);
            const engine = new HouseholdSyncEngine(
                repository,
                rpc,
                { handleError: vi.fn() } as ErrorHandler,
            );

            await engine.read(target, 'todo');
            await expect(engine.processHousehold(target)).rejects.toThrow(
                'Some Household sync operations remain pending.',
            );
            expect(await repository.snapshotRequired(target, 'todo')).toBe(true);

            await engine.processHousehold(target);

            expect(attempts).toBe(2);
            expect(await repository.snapshotRequired(target, 'todo')).toBe(false);
        });

        it('isolates the import guard and snapshot marker by scope and entity type', async () => {
            const target = importScope('isolation-a');
            const other = importScope('isolation-b');
            await writeLegacyTodos(target, [legacyTodo('target-todo', 'Target')]);
            await writeLegacyTodos(other, [legacyTodo('other-todo', 'Other')]);
            const repository = new HouseholdSyncRepository(`sync-test-${crypto.randomUUID()}`);
            await repository.reconcile(other, 'todo', [], 4, false);
            const engine = new HouseholdSyncEngine(
                repository,
                createRpc(),
                { handleError: vi.fn() } as ErrorHandler,
            );

            await engine.read(target, 'todo');

            expect(await repository.snapshotRequired(target, 'todo')).toBe(true);
            expect(await repository.snapshotRequired(other, 'todo')).toBe(false);
            expect(await repository.snapshotRequired(target, 'shopping_item')).toBe(false);
            expect(await engine.read(other, 'todo')).toEqual([]);
        });

        it('drops a duplicate legacy step and imports its sibling', async () => {
            const target = importScope('step-dedupe');
            await writeLegacySteps(target, 'legacy-todo', [
                { id: 'shared-step', todoId: 'legacy-todo', title: 'Shared', completed: false, position: 0 },
                { id: 'legacy-step', todoId: 'legacy-todo', title: 'Sibling', completed: false, position: 1 },
            ]);
            const repository = new HouseholdSyncRepository(`sync-test-${crypto.randomUUID()}`);
            await seedConfirmed(repository, target, 'todo_step', 'confirmed-step', 'shared-step', {
                title: 'Confirmed',
                completed: false,
                position: 0,
            });
            const engine = new HouseholdSyncEngine(
                repository,
                createRpc(),
                { handleError: vi.fn() } as ErrorHandler,
            );

            const steps = await engine.read(target, 'todo_step');

            expect(steps).toHaveLength(2);
            expect(steps.map((entity) => entity.fields['title']).sort())
                .toEqual(['Confirmed', 'Sibling']);
        });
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
                    ? new Promise<SyncPullResult>((resolve) => {
                        releases.set(pullScope.householdId, () => resolve({
                            status: 'ok',
                            entityType,
                            entities: [],
                            highWaterRevision: 0,
                        }));
                    })
                    : Promise.resolve<SyncPullResult>({ status: 'ok', entityType, entities: [], highWaterRevision: 0 })),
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
            let releaseCreate: (() => void) | undefined;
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
                    ? { status: 'cursor_expired' as const, entityType, entities: [], highWaterRevision: 10 }
                    : { status: 'ok' as const, entityType, entities: [], highWaterRevision: afterRevision }),
                pullSnapshot: vi.fn(async (_pullScope, entityType) => ({
                    status: 'ok' as const,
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
            let releaseCreate: (() => void) | undefined;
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
            let releaseCreate: (() => void) | undefined;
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
            let releaseCreate: (() => void) | undefined;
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

describe('HouseholdSyncRepository connection recovery', () => {
    function createRepository(): HouseholdSyncRepository {
        return new HouseholdSyncRepository(`sync-recovery-${crypto.randomUUID()}`);
    }

    function syncEntity(localId: string, title = 'Recovered task'): SyncEntity {
        return {
            key: JSON.stringify([scope.accountId, scope.householdId, 'todo', localId]),
            scopeKey: JSON.stringify([scope.accountId, scope.householdId]),
            accountId: scope.accountId,
            householdId: scope.householdId,
            entityType: 'todo',
            localId,
            externalId: null,
            serverRevision: null,
            fields: {
                title,
                note: null,
                createdAt: '2026-12-08T10:00:00.000Z',
                completedAt: null,
                favorite: false,
            },
            parentLocalId: null,
            parentExternalId: null,
            deletedLocally: false,
        };
    }

    function failingOpenRequest(error: Error): IDBOpenDBRequest {
        const request = {
            error,
            onsuccess: null,
            onerror: null,
            onupgradeneeded: null,
        } as unknown as {
            error: unknown;
            onsuccess: ((event: Event) => void) | null;
            onerror: ((event: Event) => void) | null;
            onupgradeneeded: ((event: Event) => void) | null;
        };
        queueMicrotask(() => request.onerror?.(new Event('error')));
        return request as unknown as IDBOpenDBRequest;
    }

    function spyOnDatabaseOpen() {
        const originalOpen = indexedDB.open.bind(indexedDB);
        let openedDatabase: IDBDatabase | undefined;
        const openSpy = vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
            const request = originalOpen(name, version);
            request.addEventListener('success', () => { openedDatabase = request.result; });
            return request;
        });
        return { openSpy, openedDatabase: () => openedDatabase };
    }

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('retries the open on the next operation after an open failure', async () => {
        const { openSpy } = spyOnDatabaseOpen();
        openSpy.mockImplementationOnce(() => failingOpenRequest(new Error('storage temporarily unavailable')));
        const repository = createRepository();

        await expect(repository.read(scope, 'todo')).rejects.toThrow('storage temporarily unavailable');

        await repository.create(scope, syncEntity('todo-1', 'After failure'));
        const entities = await repository.read(scope, 'todo');

        expect(entities.map((entity) => entity.fields['title'])).toEqual(['After failure']);
        expect(openSpy).toHaveBeenCalledTimes(2);
    });

    it('reopens after the cached connection is closed', async () => {
        const { openSpy, openedDatabase } = spyOnDatabaseOpen();
        const repository = createRepository();

        await repository.read(scope, 'todo');
        expect(openedDatabase()).toBeDefined();
        openedDatabase()!.close();

        await repository.create(scope, syncEntity('todo-1', 'Reopened write'));
        await repository.patch(scope, 'todo', 'todo-1', 'title', 'Reopened patch');
        const entities = await repository.read(scope, 'todo');

        expect(entities).toMatchObject([{ localId: 'todo-1', fields: { title: 'Reopened patch' } }]);
        expect(openSpy).toHaveBeenCalledTimes(2);
    });

    it('propagates a started transaction failure without retrying or reopening', async () => {
        const { openSpy } = spyOnDatabaseOpen();
        const repository = createRepository();
        await repository.read(scope, 'todo');

        const invalid = { ...syncEntity('todo-invalid') } as Record<string, unknown>;
        delete invalid['key'];

        await expect(repository.create(scope, invalid as unknown as SyncEntity))
            .rejects.toMatchObject({ name: 'DataError' });

        expect(openSpy).toHaveBeenCalledTimes(1);
        expect(await repository.read(scope, 'todo')).toEqual([]);
        expect(await repository.listOutbox(scope)).toEqual([]);
        expect(openSpy).toHaveBeenCalledTimes(1);
    });

    it('shares one reopen when concurrent operations observe the same closed connection', async () => {
        const { openSpy, openedDatabase } = spyOnDatabaseOpen();
        const repository = createRepository();

        await repository.read(scope, 'todo');
        openedDatabase()!.close();

        const [todos, steps] = await Promise.all([
            repository.read(scope, 'todo'),
            repository.read(scope, 'todo_step'),
        ]);

        expect(todos).toEqual([]);
        expect(steps).toEqual([]);
        expect(openSpy).toHaveBeenCalledTimes(2);
    });

    it('forgets a failed reopen so the following operation can open again', async () => {
        const { openSpy, openedDatabase } = spyOnDatabaseOpen();
        const repository = createRepository();
        await repository.read(scope, 'todo');
        openedDatabase()!.close();
        openSpy.mockImplementationOnce(() => failingOpenRequest(new Error('reopen failed')));

        await expect(repository.read(scope, 'todo')).rejects.toThrow('reopen failed');

        await repository.create(scope, syncEntity('todo-1', 'Recovered again'));
        await expect(repository.read(scope, 'todo')).resolves.toMatchObject([
            { localId: 'todo-1', fields: { title: 'Recovered again' } },
        ]);
        expect(openSpy).toHaveBeenCalledTimes(3);
    });

    it('shares one open request between concurrent first operations', async () => {
        const { openSpy } = spyOnDatabaseOpen();
        const repository = createRepository();

        const [todos, steps] = await Promise.all([
            repository.read(scope, 'todo'),
            repository.read(scope, 'todo_step'),
        ]);

        expect(todos).toEqual([]);
        expect(steps).toEqual([]);
        expect(openSpy).toHaveBeenCalledTimes(1);
    });

    it('recovers after IndexedDB becomes available again', async () => {
        const repository = createRepository();
        vi.stubGlobal('indexedDB', undefined);

        await expect(repository.read(scope, 'todo'))
            .rejects.toThrow('IndexedDB is required for Household synchronization.');

        vi.unstubAllGlobals();
        await repository.create(scope, syncEntity('todo-1', 'Back online'));
        await expect(repository.read(scope, 'todo')).resolves.toMatchObject([
            { localId: 'todo-1', fields: { title: 'Back online' } },
        ]);
    });
});

describe('SupabaseHouseholdSyncRpcAdapter', () => {
    function createAuth(rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>): AuthService {
        return { client: { rpc } } as unknown as AuthService;
    }

    function syncEntity(entityType: SyncEntityType, fields: Record<string, unknown>): SyncEntity {
        return {
            key: `key-${entityType}`,
            scopeKey: JSON.stringify([scope.accountId, scope.householdId]),
            accountId: scope.accountId,
            householdId: scope.householdId,
            entityType,
            localId: `local-${entityType}`,
            externalId: null,
            serverRevision: null,
            fields,
            parentLocalId: null,
            parentExternalId: null,
            deletedLocally: false,
        };
    }

    it('sends the locally stored createdAt on a todo create and maps it back', async () => {
        const rpc = vi.fn(async () => ({
            data: {
                status: 'created',
                entity_type: 'todo',
                entity_id: 'external-todo',
                household_id: scope.householdId,
                server_revision: 1,
                deleted_at: null,
                fields: {
                    title: 'Task',
                    description: null,
                    favorite: false,
                    completed: false,
                    created_at: '2026-12-01T08:30:00+00:00',
                },
            },
            error: null,
        }));
        const adapter = new SupabaseHouseholdSyncRpcAdapter(createAuth(rpc));

        const remote = await adapter.create(scope, syncEntity('todo', {
            title: 'Task',
            note: null,
            createdAt: '2026-12-01T08:30:00.000Z',
            completedAt: null,
            favorite: false,
        }), null, crypto.randomUUID());

        expect(rpc).toHaveBeenCalledWith('sync_create_entity', expect.objectContaining({
            p_entity_type: 'todo',
            p_fields: expect.objectContaining({ created_at: '2026-12-01T08:30:00.000Z' }),
        }));
        expect(remote.fields).toMatchObject({ createdAt: '2026-12-01T08:30:00.000Z' });
    });

    it('sends and maps createdAt for a shopping item create', async () => {
        const rpc = vi.fn(async () => ({
            data: {
                status: 'created',
                entity_type: 'shopping_item',
                entity_id: 'external-item',
                household_id: scope.householdId,
                server_revision: 1,
                deleted_at: null,
                fields: {
                    title: 'Milk',
                    category_id: 'groceries',
                    position: 0,
                    checked: false,
                    created_at: '2026-11-15T09:00:00+00:00',
                },
            },
            error: null,
        }));
        const adapter = new SupabaseHouseholdSyncRpcAdapter(createAuth(rpc));

        const remote = await adapter.create(scope, syncEntity('shopping_item', {
            title: 'Milk',
            categoryId: 'groceries',
            position: 0,
            checked: false,
            createdAt: '2026-11-15T09:00:00.000Z',
        }), null, crypto.randomUUID());

        expect(rpc).toHaveBeenCalledWith('sync_create_entity', expect.objectContaining({
            p_entity_type: 'shopping_item',
            p_fields: expect.objectContaining({ created_at: '2026-11-15T09:00:00.000Z' }),
        }));
        expect(remote.fields).toMatchObject({ createdAt: '2026-11-15T09:00:00.000Z' });
    });

    it('maps created_at from delta payloads for todo and shopping items', async () => {
        const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => {
            const entityType = args['p_entity_type'];
            return {
                data: {
                    status: 'ok',
                    entity_type: entityType,
                    entities: [{
                        entity_type: entityType,
                        entity_id: `external-${entityType}`,
                        household_id: scope.householdId,
                        server_revision: 2,
                        deleted_at: null,
                        fields: entityType === 'todo'
                            ? {
                                title: 'Task',
                                description: null,
                                favorite: false,
                                completed: false,
                                created_at: '2026-12-01T08:30:00+00:00',
                            }
                            : {
                                title: 'Milk',
                                category_id: 'groceries',
                                position: 0,
                                checked: false,
                                created_at: '2026-11-15T09:00:00+00:00',
                            },
                    }],
                    high_water_revision: 2,
                },
                error: null,
            };
        });
        const adapter = new SupabaseHouseholdSyncRpcAdapter(createAuth(rpc));

        const todo = await adapter.pullDelta(scope, 'todo', 0);
        const shopping = await adapter.pullDelta(scope, 'shopping_item', 0);

        expect(todo.entities[0].fields).toMatchObject({ createdAt: '2026-12-01T08:30:00.000Z' });
        expect(shopping.entities[0].fields).toMatchObject({ createdAt: '2026-11-15T09:00:00.000Z' });
    });

    it('sends due_date on a todo create and maps it back without shifting the calendar day', async () => {
        const rpc = vi.fn(async () => ({
            data: {
                status: 'created',
                entity_type: 'todo',
                entity_id: 'external-todo',
                household_id: scope.householdId,
                server_revision: 1,
                deleted_at: null,
                fields: {
                    title: 'Task',
                    description: null,
                    favorite: false,
                    completed: false,
                    created_at: '2026-12-01T08:30:00+00:00',
                    due_date: '2026-12-31',
                },
            },
            error: null,
        }));
        const adapter = new SupabaseHouseholdSyncRpcAdapter(createAuth(rpc));

        const remote = await adapter.create(scope, syncEntity('todo', {
            title: 'Task',
            note: null,
            createdAt: '2026-12-01T08:30:00.000Z',
            completedAt: null,
            dueDate: '2026-12-31',
            favorite: false,
        }), null, crypto.randomUUID());

        expect(rpc).toHaveBeenCalledWith('sync_create_entity', expect.objectContaining({
            p_entity_type: 'todo',
            p_fields: expect.objectContaining({ due_date: '2026-12-31' }),
        }));
        expect(remote.fields).toMatchObject({ dueDate: '2026-12-31' });
    });

    it('sends due_date null on a todo create without a due date', async () => {
        const rpc = vi.fn(async () => ({
            data: {
                status: 'created',
                entity_type: 'todo',
                entity_id: 'external-todo',
                household_id: scope.householdId,
                server_revision: 1,
                deleted_at: null,
                fields: {
                    title: 'Task',
                    description: null,
                    favorite: false,
                    completed: false,
                    created_at: '2026-12-01T08:30:00+00:00',
                    due_date: null,
                },
            },
            error: null,
        }));
        const adapter = new SupabaseHouseholdSyncRpcAdapter(createAuth(rpc));

        const remote = await adapter.create(scope, syncEntity('todo', {
            title: 'Task',
            note: null,
            createdAt: '2026-12-01T08:30:00.000Z',
            completedAt: null,
            dueDate: null,
            favorite: false,
        }), null, crypto.randomUUID());

        expect(rpc).toHaveBeenCalledWith('sync_create_entity', expect.objectContaining({
            p_entity_type: 'todo',
            p_fields: expect.objectContaining({ due_date: null }),
        }));
        expect(remote.fields).toMatchObject({ dueDate: null });
    });

    it('normalizes due_date from delta and snapshot payloads including missing values', async () => {
        const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => {
            const entityType = args['p_entity_type'];
            return {
                data: {
                    status: 'ok',
                    entity_type: entityType,
                    entities: [{
                        entity_type: entityType,
                        entity_id: 'external-todo',
                        household_id: scope.householdId,
                        server_revision: 2,
                        deleted_at: null,
                        fields: {
                            title: 'Task',
                            description: null,
                            favorite: false,
                            completed: false,
                            created_at: '2026-12-01T08:30:00+00:00',
                            due_date: args['p_after_revision'] === 0 ? '2026-12-31' : null,
                        },
                    }],
                    high_water_revision: 2,
                },
                error: null,
            };
        });
        const adapter = new SupabaseHouseholdSyncRpcAdapter(createAuth(rpc));

        const delta = await adapter.pullDelta(scope, 'todo', 0);
        const snapshot = await adapter.pullSnapshot(scope, 'todo');

        expect(delta.entities[0].fields).toMatchObject({ dueDate: '2026-12-31' });
        expect(snapshot.entities[0].fields).toMatchObject({ dueDate: null });
    });

    it('maps a missing due_date to null on pull', async () => {
        const rpc = vi.fn(async () => ({
            data: {
                status: 'ok',
                entity_type: 'todo',
                entities: [{
                    entity_type: 'todo',
                    entity_id: 'external-todo',
                    household_id: scope.householdId,
                    server_revision: 2,
                    deleted_at: null,
                    fields: {
                        title: 'Task',
                        description: null,
                        favorite: false,
                        completed: false,
                        created_at: '2026-12-01T08:30:00+00:00',
                    },
                }],
                high_water_revision: 2,
            },
            error: null,
        }));
        const adapter = new SupabaseHouseholdSyncRpcAdapter(createAuth(rpc));

        const result = await adapter.pullDelta(scope, 'todo', 0);

        expect(result.entities[0].fields).toMatchObject({ dueDate: null });
    });

    it('patches dueDate as due_date forwarding strings and null unchanged', async () => {
        const rpc = vi.fn(async () => ({
            data: { status: 'patched', server_revision: 3 },
            error: null,
        }));
        const adapter = new SupabaseHouseholdSyncRpcAdapter(createAuth(rpc));

        await adapter.patch(scope, 'todo', 'external-todo', 'dueDate', '2026-12-31');
        await adapter.patch(scope, 'todo', 'external-todo', 'dueDate', null);

        expect(rpc).toHaveBeenNthCalledWith(1, 'sync_patch_entity', expect.objectContaining({
            p_entity_type: 'todo',
            p_field_name: 'due_date',
            p_field_value: '2026-12-31',
        }));
        expect(rpc).toHaveBeenNthCalledWith(2, 'sync_patch_entity', expect.objectContaining({
            p_entity_type: 'todo',
            p_field_name: 'due_date',
            p_field_value: null,
        }));
    });
});
