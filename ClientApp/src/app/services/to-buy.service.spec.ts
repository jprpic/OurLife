import 'fake-indexeddb/auto';

import { createStore, get, set } from 'idb-keyval';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ShoppingItem } from '../models/shopping.model';
import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';
import { ToBuyService, ShoppingDataError } from './to-buy.service';
import { HouseholdSyncEngine, SyncEntity, SyncEntityType } from './household-sync-engine';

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

        const items = await TestBed.inject(ToBuyService).addItem(' milk ', 'groceries');

        expect(engine.create).toHaveBeenCalledWith(
            { accountId: 'user-1', householdId: 'household-1' },
            'shopping_item',
            {
                title: 'Milk',
                categoryId: 'groceries',
                position: 0,
                checked: false,
                createdAt: expect.any(String),
            },
        );
        expect(items).toMatchObject([{ title: 'Milk', categoryId: 'groceries' }]);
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
            expect.objectContaining<ShoppingDataError>({ reason: 'unavailable-membership' }),
        );
        expect(reconcileRemovedMembership).toHaveBeenCalledWith('household-1');
        expect(from).not.toHaveBeenCalled();
        expect(engine.read).not.toHaveBeenCalled();
    });
});
