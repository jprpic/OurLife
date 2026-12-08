import 'fake-indexeddb/auto';

import { createStore, get, set } from 'idb-keyval';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorHandler, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ShoppingItem } from '../models/shopping.model';
import { AuthService } from './auth.service';
import {
    ActiveContext,
    HouseholdContextService,
    HouseholdMembership,
    HouseholdSelectionStatus,
} from './household-context.service';
import { ToBuyService } from './to-buy.service';
import {
    HouseholdSyncEngine,
    HouseholdSyncRepository,
    HouseholdSyncRpcAdapter,
    SyncEntity,
    SyncEntityType,
    SyncRemoteEntity,
    SyncScope,
} from './household-sync-engine';

const shoppingStore = createStore('our-life-to-buy-db', 'to-buy-store');
const shoppingKey = 'shopping-items';

function syncShopping(id: string, fields: Record<string, unknown>): SyncEntity {
    return {
        key: id,
        scopeKey: '["user-1","household-1"]',
        accountId: 'user-1',
        householdId: 'household-1',
        entityType: 'shopping_item',
        localId: id,
        externalId: null,
        serverRevision: null,
        fields,
        parentLocalId: null,
        parentExternalId: null,
        deletedLocally: false,
    };
}

function fakeSyncEngine(initialEntities: SyncEntity[] = []) {
    const entities = [...initialEntities];
    return {
        read: vi.fn(async (_scope, entityType: SyncEntityType) =>
            entities.filter((entity) => entity.entityType === entityType),
        ),
        create: vi.fn(async (_scope, entityType: SyncEntityType, fields: Record<string, unknown>) => {
            const entity = syncShopping(`local-${crypto.randomUUID()}`, fields);
            entity.entityType = entityType;
            entities.push(entity);
            return entity;
        }),
        patch: vi.fn(async (_scope, entityType: SyncEntityType, localId: string, field: string, value: unknown) => {
            const entity = entities.find((candidate) =>
                candidate.entityType === entityType && candidate.localId === localId,
            );
            if (!entity) return null;
            entity.fields[field] = value;
            return entity;
        }),
        delete: vi.fn(async (_scope, entityType: SyncEntityType, localId: string) => {
            const index = entities.findIndex((entity) =>
                entity.entityType === entityType && entity.localId === localId,
            );
            if (index >= 0) entities.splice(index, 1);
        }),
    };
}

describe('ToBuyService ordering', () => {
    let service: ToBuyService;

    beforeEach(async () => {
        service = new ToBuyService();
        await set(shoppingKey, [], shoppingStore);
    });

    it('preserves the existing stored order without rewriting legacy items', async () => {
        const legacyItems = [
            { id: 'newer', title: 'Apples', categoryId: 'groceries', checked: false, createdAt: '2026-01-03' },
            { id: 'older', title: 'Bread', categoryId: 'groceries', checked: false, createdAt: '2026-01-01' },
            { id: 'soap', title: 'Soap', categoryId: 'hygiene', checked: false, createdAt: '2026-01-02' },
        ];
        await set(shoppingKey, legacyItems, shoppingStore);

        const items = (await service.getItems()).items;
        expect(items).toEqual(legacyItems);
        expect(await get<ShoppingItem[]>(shoppingKey, shoppingStore)).toEqual(legacyItems);
    });

    it('persists category-local order and prepends new items', async () => {
        const items: ShoppingItem[] = [
            { id: 'first', title: 'Apples', categoryId: 'groceries', checked: false, createdAt: '2026-01-02' },
            { id: 'second', title: 'Bread', categoryId: 'groceries', checked: false, createdAt: '2026-01-01' },
            { id: 'other', title: 'Soap', categoryId: 'hygiene', checked: false, createdAt: '2025-12-31' },
        ];
        await set(shoppingKey, items, shoppingStore);

        const reordered = await service.reorderItems('groceries', ['second', 'first']);
        expect(reordered.map(({ id }) => id)).toEqual(['second', 'first', 'other']);
        await expect(service.reorderItems('groceries', ['second', 'other'])).rejects.toThrow(
            'Reordered items must contain every item in the selected category exactly once.',
        );

        const withNewItem = await service.addItem(' milk ', 'groceries');
        expect(withNewItem.filter((item) => item.categoryId === 'groceries').map(({ title }) => title))
            .toEqual(['Milk', 'Bread', 'Apples']);
        expect(withNewItem.filter((item) => item.categoryId === 'hygiene').map(({ id }) => id)).toEqual(['other']);
    });
});

describe('ToBuyService Household adapter', () => {
    it('reads local Household shopping items with the local source and category order', async () => {
        const engine = fakeSyncEngine([
            syncShopping('item-later', {
                title: 'Bread',
                categoryId: 'groceries',
                position: 1,
                checked: false,
                createdAt: '2026-12-04T12:00:00.000Z',
            }),
            syncShopping('item-first', {
                title: 'Milk',
                categoryId: 'groceries',
                position: 0,
                checked: false,
                createdAt: '2026-12-04T12:00:00.000Z',
            }),
        ]);
        TestBed.configureTestingModule({
            providers: [
                ToBuyService,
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

        const result = await TestBed.inject(ToBuyService).getItems();
        expect(result).toEqual({
            source: 'local',
            items: [
                {
                    id: 'item-first',
                    title: 'Milk',
                    categoryId: 'groceries',
                    checked: false,
                    createdAt: '2026-12-04T12:00:00.000Z',
                },
                {
                    id: 'item-later',
                    title: 'Bread',
                    categoryId: 'groceries',
                    checked: false,
                    createdAt: '2026-12-04T12:00:00.000Z',
                },
            ],
        });
    });

    it('reports remote creation instants and orders category ties by them', async () => {
        const engine = fakeSyncEngine([
            syncShopping('item-newer', {
                title: 'Newer',
                categoryId: 'groceries',
                position: 0,
                checked: false,
                createdAt: '2026-12-05T12:00:00.000Z',
            }),
            syncShopping('item-older', {
                title: 'Older',
                categoryId: 'groceries',
                position: 0,
                checked: false,
                createdAt: '2026-12-03T12:00:00.000Z',
            }),
        ]);
        TestBed.configureTestingModule({
            providers: [
                ToBuyService,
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

        const result = await TestBed.inject(ToBuyService).getItems();

        expect(result.items.map((item) => item.title)).toEqual(['Newer', 'Older']);
        expect(result.items[0].createdAt).toBe('2026-12-05T12:00:00.000Z');
        expect(result.items[1].createdAt).toBe('2026-12-03T12:00:00.000Z');
    });

    it('reads Household items while the restored context is unverified', async () => {
        const from = vi.fn();
        const reconcileRemovedMembership = vi.fn();
        const engine = fakeSyncEngine([
            syncShopping('item-first', {
                title: 'Milk',
                categoryId: 'groceries',
                position: 0,
                checked: false,
                createdAt: '2026-12-04T12:00:00.000Z',
            }),
        ]);
        TestBed.configureTestingModule({
            providers: [
                ToBuyService,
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

        const result = await TestBed.inject(ToBuyService).getItems();

        expect(result.source).toBe('local');
        expect(result.items.map(({ id, title }) => ({ id, title })))
            .toEqual([{ id: 'item-first', title: 'Milk' }]);
        expect(reconcileRemovedMembership).not.toHaveBeenCalled();
        expect(from).not.toHaveBeenCalled();
    });

    it('creates a Household item locally with its selected category', async () => {
        const engine = fakeSyncEngine();
        TestBed.configureTestingModule({
            providers: [
                ToBuyService,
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

        const items = await TestBed.inject(ToBuyService).addItem(' ibuprofen ', 'health');

        expect(engine.create).toHaveBeenCalledWith(
            { accountId: 'user-1', householdId: 'household-1' },
            'shopping_item',
            {
                title: 'Ibuprofen',
                categoryId: 'health',
                position: 0,
                checked: false,
                createdAt: expect.any(String),
            },
        );
        expect(items).toMatchObject([{ title: 'Ibuprofen', categoryId: 'health' }]);
    });

    it('reconciles and rejects operations when membership disappeared', async () => {
        const reconcileRemovedMembership = vi.fn();
        const from = vi.fn();
        const engine = fakeSyncEngine();

        TestBed.configureTestingModule({
            providers: [
                ToBuyService,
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

        await expect(TestBed.inject(ToBuyService).getItems()).rejects.toEqual(
            expect.objectContaining({ reason: 'unavailable-membership' }),
        );
        expect(reconcileRemovedMembership).toHaveBeenCalledWith('household-1');
        expect(from).not.toHaveBeenCalled();
        expect(engine.read).not.toHaveBeenCalled();
    });

    it('maps the item sync status without field-level detail', async () => {
        const engine = fakeSyncEngine([
            {
                ...syncShopping('item-1', {
                    title: 'Milk',
                    categoryId: 'groceries',
                    position: 0,
                    checked: false,
                    createdAt: '2026-12-04T12:00:00.000Z',
                }),
                syncStatus: 'failed',
                pendingFields: ['title'],
            },
        ]);
        TestBed.configureTestingModule({
            providers: [
                ToBuyService,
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

        const result = await TestBed.inject(ToBuyService).getItems();

        expect(result.items[0]).toMatchObject({ id: 'item-1', syncStatus: 'failed' });
        expect(result.items[0]).not.toHaveProperty('pendingFields');
    });
});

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
    const repository = new HouseholdSyncRepository(`shopping-sync-${crypto.randomUUID()}`);
    const engine = new ManualSyncEngine(
        repository,
        rpc,
        { handleError: vi.fn() } as unknown as ErrorHandler,
    );
    const context = options.context ?? createContext();
    const service = new ToBuyService(
        { user: signal({ id: 'user-1' }) } as unknown as AuthService,
        context as unknown as HouseholdContextService,
        engine,
    );
    return { rpc, repository, engine, service, context };
}

describe('ToBuyService Household mutation adapter', () => {
    it('shows a Household item before its create RPC resolves and marks it synced after acknowledgment', async () => {
        const create = deferred<SyncRemoteEntity>();
        const rpc = createRpc({ create: vi.fn(() => create.promise) });
        const harness = createHarness({ rpc });

        const items = await harness.service.addItem(' milk ', 'groceries');

        expect(items).toMatchObject([{
            title: 'Milk',
            categoryId: 'groceries',
            checked: false,
            syncStatus: 'pending',
        }]);
        expect(await harness.repository.listOutbox(householdScope))
            .toMatchObject([{ kind: 'create', entityType: 'shopping_item' }]);
        await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledOnce());

        const [item] = items;
        create.resolve(createRemote('shopping_item', 'external-item-1', {
            title: 'Milk',
            categoryId: 'groceries',
            position: 0,
            checked: false,
            createdAt: item.createdAt,
        }));
        await harness.engine.processHousehold(householdScope);

        expect((await harness.service.getItems()).items)
            .toMatchObject([{ id: item.id, syncStatus: 'synced' }]);
        expect(await harness.repository.listOutbox(householdScope)).toEqual([]);
    });

    it('edits a Household title locally before the patch RPC resolves', async () => {
        const patch = deferred<{ serverRevision: number }>();
        const rpc = createRpc({ patch: vi.fn(() => patch.promise) });
        const harness = createHarness({ rpc });
        const [item] = await harness.service.addItem('Milk', 'groceries');
        await harness.engine.processHousehold(householdScope);

        const updated = await harness.service.updateItem(item.id, { title: ' oat milk ' });

        expect(updated).toMatchObject([{
            id: item.id,
            title: 'Oat milk',
            categoryId: 'groceries',
            syncStatus: 'pending',
        }]);
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalledWith(
            householdScope,
            'shopping_item',
            'external-' + item.id,
            'title',
            'Oat milk',
        ));

        patch.resolve({ serverRevision: 2 });
        await harness.engine.processHousehold(householdScope);

        expect((await harness.service.getItems()).items[0].syncStatus).toBe('synced');
        expect(await harness.repository.listOutbox(householdScope)).toEqual([]);
    });

    it('skips the write when fields are unchanged, the title is blank, or the item is missing', async () => {
        const harness = createHarness();
        const [item] = await harness.service.addItem('Milk', 'groceries');
        await harness.engine.processHousehold(householdScope);

        const unchanged = await harness.service.updateItem(item.id, {
            title: 'Milk',
            categoryId: 'groceries',
        });
        const blank = await harness.service.updateItem(item.id, { title: '   ' });
        const missing = await harness.service.updateItem('missing-item', { title: 'Ghost' });

        expect(unchanged).toMatchObject([{ id: item.id, title: 'Milk' }]);
        expect(blank).toMatchObject([{ id: item.id, title: 'Milk' }]);
        expect(missing).toMatchObject([{ id: item.id, title: 'Milk' }]);
        expect(harness.rpc.patch).not.toHaveBeenCalled();
        expect(await harness.repository.listOutbox(householdScope)).toEqual([]);
    });

    it('moves an item to a category locally before its patches resolve', async () => {
        const patch = deferred<{ serverRevision: number }>();
        const rpc = createRpc({ patch: vi.fn(() => patch.promise) });
        const harness = createHarness({ rpc });
        const [item] = await harness.service.addItem('Milk', 'groceries');
        await harness.engine.processHousehold(householdScope);

        const moved = await harness.service.updateItem(item.id, { categoryId: 'hygiene' });

        expect(moved).toMatchObject([{
            id: item.id,
            title: 'Milk',
            categoryId: 'hygiene',
            syncStatus: 'pending',
        }]);
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalledWith(
            householdScope, 'shopping_item', 'external-' + item.id, 'categoryId', 'hygiene',
        ));
        expect((await harness.repository.listOutbox(householdScope))
            .map((operation) => [operation.field, operation.value]))
            .toEqual(expect.arrayContaining([['position', 0]]));

        patch.resolve({ serverRevision: 2 });
        await harness.engine.processHousehold(householdScope);

        expect(rpc.patch).toHaveBeenCalledWith(
            householdScope, 'shopping_item', 'external-' + item.id, 'position', 0,
        );
        expect((await harness.service.getItems()).items[0].syncStatus).toBe('synced');
    });

    it('appends an item to the end of a non-empty target category', async () => {
        const harness = createHarness();
        const first = (await harness.service.addItem('First', 'hygiene'))
            .find((item) => item.title === 'First')!;
        await harness.service.updateItem(first.id, { categoryId: 'car' });
        await vi.waitFor(() => expect(harness.rpc.patch).toHaveBeenCalledWith(
            householdScope, 'shopping_item', 'external-' + first.id, 'position', 0,
        ));

        const second = (await harness.service.addItem('Second', 'groceries'))
            .find((item) => item.title === 'Second')!;
        await harness.service.updateItem(second.id, { categoryId: 'car' });

        await vi.waitFor(() => expect(harness.rpc.patch).toHaveBeenCalledWith(
            householdScope, 'shopping_item', 'external-' + second.id, 'position', 1,
        ));
    });

    it('reorders items locally before their position patches resolve', async () => {
        const patch = deferred<{ serverRevision: number }>();
        const rpc = createRpc({ patch: vi.fn(() => patch.promise) });
        const harness = createHarness({ rpc });
        const first = (await harness.service.addItem('First', 'groceries'))
            .find((item) => item.title === 'First')!;
        const second = (await harness.service.addItem('Second', 'groceries'))
            .find((item) => item.title === 'Second')!;
        await harness.engine.processHousehold(householdScope);

        const reordered = await harness.service.reorderItems(
            'groceries',
            [second.id, first.id],
        );

        expect(reordered.map(({ id }) => id)).toEqual([second.id, first.id]);
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalledOnce());
        expect((await harness.service.getItems()).items.map(({ id }) => id))
            .toEqual([second.id, first.id]);

        patch.resolve({ serverRevision: 2 });
        await harness.engine.processHousehold(householdScope);

        expect(rpc.patch).toHaveBeenCalledTimes(2);
        expect((await harness.service.getItems()).items.map(({ id }) => id))
            .toEqual([second.id, first.id]);
    });

    it('flips a checked state locally before the checked patch resolves', async () => {
        const patch = deferred<{ serverRevision: number }>();
        const rpc = createRpc({ patch: vi.fn(() => patch.promise) });
        const harness = createHarness({ rpc });
        const [item] = await harness.service.addItem('Milk', 'groceries');
        await harness.engine.processHousehold(householdScope);

        const toggled = await harness.service.toggleChecked(item.id);

        expect(toggled).toMatchObject([{ id: item.id, checked: true, syncStatus: 'pending' }]);
        await vi.waitFor(() => expect(rpc.patch).toHaveBeenCalledWith(
            householdScope, 'shopping_item', 'external-' + item.id, 'checked', true,
        ));

        patch.resolve({ serverRevision: 2 });
        await harness.engine.processHousehold(householdScope);

        expect((await harness.service.getItems()).items[0].syncStatus).toBe('synced');
    });

    it('hides only checked items immediately and enqueues a delete for each', async () => {
        const harness = createHarness();
        const milk = (await harness.service.addItem('Milk', 'groceries'))
            .find((item) => item.title === 'Milk')!;
        const bread = (await harness.service.addItem('Bread', 'groceries'))
            .find((item) => item.title === 'Bread')!;
        await harness.service.toggleChecked(milk.id);
        await vi.waitFor(async () => {
            expect((await harness.service.getItems()).items
                .find((item) => item.id === milk.id)?.checked).toBe(true);
        });

        harness.engine.autoProcess = false;
        const remaining = await harness.service.clearChecked();

        expect(remaining.map(({ id }) => id)).toEqual([bread.id]);
        expect((await harness.repository.listOutbox(householdScope))
            .filter((operation) => operation.kind === 'delete'))
            .toMatchObject([{ entityType: 'shopping_item', localId: milk.id }]);
    });

    it('deletes an item locally and cancels its unsent create without an RPC', async () => {
        const harness = createHarness();
        harness.engine.autoProcess = false;

        const [item] = await harness.service.addItem('Milk', 'groceries');
        const remaining = await harness.service.deleteItem(item.id);

        expect(remaining).toEqual([]);
        expect(await harness.repository.listOutbox(householdScope)).toEqual([]);

        harness.engine.autoProcess = true;
        await harness.engine.processHousehold(householdScope);

        expect(harness.rpc.create).not.toHaveBeenCalled();
        expect(harness.rpc.delete).not.toHaveBeenCalled();
        expect((await harness.service.getItems()).items).toEqual([]);
    });

    it('completes a submitted create before sending its delete', async () => {
        const create = deferred<SyncRemoteEntity>();
        const events: string[] = [];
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
        const [item] = await harness.service.addItem('Milk', 'groceries');
        await vi.waitFor(() => expect(rpc.create).toHaveBeenCalledOnce());

        expect(await harness.service.deleteItem(item.id)).toEqual([]);

        create.resolve(createRemote('shopping_item', 'external-item-1', {
            title: 'Milk',
            categoryId: 'groceries',
            position: 0,
            checked: false,
            createdAt: item.createdAt,
        }));
        await harness.engine.processHousehold(householdScope);

        expect(events).toEqual(['create', 'delete']);
        expect(rpc.delete).toHaveBeenCalledWith(householdScope, 'shopping_item', 'external-item-1');
    });

    it('keeps an item visible as failed after a rejected patch and retries to synced', async () => {
        let attempts = 0;
        const rpc = createRpc({
            patch: vi.fn(async () => {
                attempts++;
                if (attempts === 1) throw new Error('offline');
                return { serverRevision: 2 };
            }),
        });
        const harness = createHarness({ rpc });
        const [item] = await harness.service.addItem('Milk', 'groceries');
        await harness.engine.processHousehold(householdScope);

        await harness.service.updateItem(item.id, { title: 'Oat milk' });

        await vi.waitFor(async () => {
            expect((await harness.service.getItems()).items[0].syncStatus).toBe('failed');
        });
        expect((await harness.service.getItems()).items[0])
            .toMatchObject({ id: item.id, title: 'Oat milk', syncStatus: 'failed' });

        await harness.engine.processHousehold(householdScope);

        expect(attempts).toBe(2);
        expect((await harness.service.getItems()).items[0].syncStatus).toBe('synced');
    });

    it('rejects Household writes when a verified membership disappeared', async () => {
        const harness = createHarness({
            context: createContext({ memberships: [], selectionStatus: 'verified' }),
        });

        await expect(harness.service.addItem('Shared task', 'groceries')).rejects.toEqual(
            expect.objectContaining({ reason: 'unavailable-membership' }),
        );

        expect(harness.context.reconcileRemovedMembership).toHaveBeenCalledWith('household-1');
        expect(harness.rpc.create).not.toHaveBeenCalled();
        expect(await harness.repository.listOutbox(householdScope)).toEqual([]);
    });

    it('reads and writes the local snapshot while the restored context is unverified', async () => {
        const harness = createHarness({
            context: createContext({ memberships: [], selectionStatus: 'unverified' }),
        });

        const [item] = await harness.service.addItem('Cached item', 'groceries');
        const updated = await harness.service.updateItem(item.id, { title: 'Cached edit' });
        const remaining = await harness.service.deleteItem(item.id);

        expect(updated).toMatchObject([{
            id: item.id,
            title: 'Cached edit',
            syncStatus: 'pending',
        }]);
        expect(remaining).toEqual([]);
        expect(harness.context.reconcileRemovedMembership).not.toHaveBeenCalled();
    });
});

describe('ToBuyService Personal mutation adapter', () => {
    beforeEach(async () => {
        await set(shoppingKey, [], shoppingStore);
    });

    it('keeps personal create, edit, category, check, clear, and delete in local storage', async () => {
        const service = new ToBuyService();

        const [milk] = await service.addItem(' milk ', 'groceries');
        const [bread] = await service.addItem(' bread ', 'groceries');

        const edited = await service.updateItem(milk.id, {
            title: 'oat milk',
            categoryId: 'hygiene',
        });

        expect(edited.map(({ id, title, categoryId }) => ({ id, title, categoryId }))).toEqual([
            { id: bread.id, title: 'Bread', categoryId: 'groceries' },
            { id: milk.id, title: 'Oat milk', categoryId: 'hygiene' },
        ]);

        const stored = await get<ShoppingItem[]>(shoppingKey, shoppingStore);
        expect(stored).toMatchObject([
            { id: bread.id, title: 'Bread', categoryId: 'groceries' },
            { id: milk.id, title: 'Oat milk', categoryId: 'hygiene' },
        ]);
        expect(Object.keys(stored![0])).not.toContain('externalId');
        expect(Object.keys(stored![0])).not.toContain('syncStatus');

        expect(await service.updateItem(milk.id, { title: '   ' })).toMatchObject([
            { id: bread.id },
            { id: milk.id, title: 'Oat milk', categoryId: 'hygiene' },
        ]);
        expect(await service.updateItem('missing-item', { title: 'Ghost' })).toMatchObject([
            { id: bread.id },
            { id: milk.id },
        ]);

        const toggled = await service.toggleChecked(bread.id);
        expect(toggled.find((item) => item.id === bread.id)?.checked).toBe(true);

        expect((await service.clearChecked()).map(({ id }) => id)).toEqual([milk.id]);
        expect(await service.deleteItem(milk.id)).toEqual([]);
        expect(await get<ShoppingItem[]>(shoppingKey, shoppingStore)).toEqual([]);
    });
});
