import 'fake-indexeddb/auto';

import { createStore, get, set } from 'idb-keyval';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ShoppingItem } from '../models/shopping.model';
import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';
import { ToBuyService, ShoppingDataError } from './to-buy.service';

const shoppingStore = createStore('our-life-to-buy-db', 'to-buy-store');
const shoppingKey = 'shopping-items';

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

describe('ToBuyService Household scope', () => {
    it('uses live Shopping rows first and a fresh scoped snapshot only for network failure', async () => {
        let shoppingResult: { data: unknown; error: { message: string } | null } = {
            data: [{
                id: 'item-1',
                household_id: 'household-1',
                title: 'Milk',
                category_id: 'groceries',
                position: 0,
                checked: false,
                created_at: '2026-12-04T12:00:00.000Z',
            }],
            error: null,
        };
        const order3 = vi.fn(async () => shoppingResult);
        const order2 = vi.fn(() => ({ order: order3 }));
        const order1 = vi.fn(() => ({ order: order2 }));
        const eq = vi.fn(() => ({ order: order1 }));
        const select = vi.fn(() => ({ eq }));

        TestBed.configureTestingModule({
            providers: [
                ToBuyService,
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

        const service = TestBed.inject(ToBuyService);
        expect((await service.getItems()).source).toBe('live');

        shoppingResult = { data: null, error: { message: 'offline' } };
        const cached = await service.getItems();
        expect(cached.source).toBe('cached');
        expect(cached.items).toMatchObject([{ id: 'item-1', title: 'Milk' }]);

        shoppingResult = { data: [], error: null };
        expect(await service.getItems()).toEqual({ source: 'live', items: [] });
    });

    it('adds and maps an item with its selected category', async () => {
        const insert = vi.fn(() => ({
            select: vi.fn(async () => ({
                data: [{
                    id: 'shopping-household-1',
                    household_id: 'household-1',
                    title: 'Milk',
                    category_id: 'groceries',
                    position: 0,
                    checked: false,
                    created_at: '2026-12-04T12:00:00.000Z',
                }],
                error: null,
            })),
        }));
        const from = vi.fn(() => ({
            insert,
            select: vi.fn(() => ({
                eq: vi.fn(() => ({
                    order: vi.fn(() => ({
                        order: vi.fn(() => ({
                            order: vi.fn(async () => ({
                                data: [{
                                    id: 'shopping-household-1',
                                    household_id: 'household-1',
                                    title: 'Milk',
                                    category_id: 'groceries',
                                    position: 0,
                                    checked: false,
                                    created_at: '2026-12-04T12:00:00.000Z',
                                }],
                                error: null,
                            })),
                        })),
                    })),
                })),
            })),
        }));

        TestBed.configureTestingModule({
            providers: [
                ToBuyService,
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

        const items = await TestBed.inject(ToBuyService).addItem(' milk ', 'groceries');

        expect(insert).toHaveBeenCalledWith({
            household_id: 'household-1',
            title: 'Milk',
            category_id: 'groceries',
            position: 0,
            checked: false,
        });
        expect(items).toEqual([{
            id: 'shopping-household-1',
            title: 'Milk',
            categoryId: 'groceries',
            checked: false,
            createdAt: '2026-12-04T12:00:00.000Z',
        }]);
    });

    it('throws needs-connection when a Household write is not confirmed', async () => {
        const insert = vi.fn(() => ({
            select: vi.fn(async () => ({ data: null, error: { message: 'offline' } })),
        }));

        TestBed.configureTestingModule({
            providers: [
                ToBuyService,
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

        await expect(TestBed.inject(ToBuyService).addItem('Milk', 'groceries')).rejects.toEqual(
            expect.objectContaining<ShoppingDataError>({ reason: 'needs-connection' }),
        );
    });

    it('reconciles and rejects operations when membership disappeared', async () => {
        const reconcileRemovedMembership = vi.fn();
        const from = vi.fn();

        TestBed.configureTestingModule({
            providers: [
                ToBuyService,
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

        await expect(TestBed.inject(ToBuyService).getItems()).rejects.toEqual(
            expect.objectContaining<ShoppingDataError>({ reason: 'unavailable-membership' }),
        );
        expect(reconcileRemovedMembership).toHaveBeenCalledWith('household-1');
        expect(from).not.toHaveBeenCalled();
    });
});
