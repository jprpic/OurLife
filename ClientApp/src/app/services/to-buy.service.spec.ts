import 'fake-indexeddb/auto';

import { createStore, get, set } from 'idb-keyval';
import { beforeEach, describe, expect, it } from 'vitest';

import { ShoppingItem } from '../models/shopping.model';
import { ToBuyService } from './to-buy.service';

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

        const items = await service.getItems();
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

        const withNewItem = await service.addItem(' Milk ', 'groceries');
        expect(withNewItem.filter((item) => item.categoryId === 'groceries').map(({ title }) => title))
            .toEqual(['Milk', 'Bread', 'Apples']);
        expect(withNewItem.filter((item) => item.categoryId === 'hygiene').map(({ id }) => id)).toEqual(['other']);
    });
});
