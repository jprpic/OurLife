import { Injectable } from '@angular/core';
import { createStore, get, set } from 'idb-keyval';

import { ShoppingCategoryId, ShoppingItem } from '../models/shopping.model';
import { capitalizeTodoTitle } from '../utils/todo-title.utils';

const toBuyStore = createStore('our-life-to-buy-db', 'to-buy-store');
const toBuyKey = 'shopping-items';

@Injectable({ providedIn: 'root' })
export class ToBuyService {
    private readonly hasIndexedDb = typeof indexedDB !== 'undefined';

    async getItems(): Promise<ShoppingItem[]> {
        if (!this.hasIndexedDb) {
            return [];
        }

        const items = await get<ShoppingItem[]>(toBuyKey, toBuyStore);
        return items ?? [];
    }

    async addItem(title: string, categoryId: ShoppingCategoryId): Promise<ShoppingItem[]> {
        const trimmed = title.trim();
        if (!trimmed) {
            return this.getItems();
        }

        const items = await this.getItems();
        const item: ShoppingItem = {
            id: crypto.randomUUID(),
            title: capitalizeTodoTitle(trimmed),
            categoryId,
            checked: false,
            createdAt: new Date().toISOString(),
        };
        return this.saveItems([item, ...items]);
    }

    async reorderItems(categoryId: ShoppingCategoryId, orderedItemIds: string[]): Promise<ShoppingItem[]> {
        const items = await this.getItems();
        const categoryItems = items.filter((item) => item.categoryId === categoryId);
        const orderedIds = new Set(orderedItemIds);

        if (
            orderedIds.size !== categoryItems.length
            || orderedItemIds.length !== categoryItems.length
            || categoryItems.some((item) => !orderedIds.has(item.id))
        ) {
            throw new Error('Reordered items must contain every item in the selected category exactly once.');
        }

        const itemsById = new Map(categoryItems.map((item) => [item.id, item]));
        const orderedCategoryItems = orderedItemIds.map((id) => itemsById.get(id)!);
        let nextCategoryIndex = 0;
        const reordered = items.map((item) => item.categoryId === categoryId
            ? orderedCategoryItems[nextCategoryIndex++]
            : item);
        return this.saveItems(reordered);
    }

    async toggleChecked(id: string): Promise<ShoppingItem[]> {
        const items = await this.getItems();
        const updated = items.map((item) => item.id === id ? { ...item, checked: !item.checked } : item);
        return this.saveItems(updated);
    }

    async clearChecked(): Promise<ShoppingItem[]> {
        const items = await this.getItems();
        const remaining = items.filter((item) => !item.checked);
        return this.saveItems(remaining);
    }

    private async saveItems(items: ShoppingItem[]): Promise<ShoppingItem[]> {
        if (!this.hasIndexedDb) {
            return items;
        }

        await set(toBuyKey, items, toBuyStore);
        return items;
    }
}
