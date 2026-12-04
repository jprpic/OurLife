import { Injectable, Optional } from '@angular/core';
import { createStore, get, set } from 'idb-keyval';

import { ShoppingCategoryId, ShoppingItem } from '../models/shopping.model';
import { capitalizeTodoTitle } from '../utils/todo-title.utils';
import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';

const toBuyStore = createStore('our-life-to-buy-db', 'to-buy-store');
const toBuyKey = 'shopping-items';

export type ShoppingDataErrorReason = 'needs-connection' | 'unavailable-membership';

export class ShoppingDataError extends Error {
    constructor(readonly reason: ShoppingDataErrorReason) {
        super(reason);
        this.name = 'ShoppingDataError';
    }
}

@Injectable({ providedIn: 'root' })
export class ToBuyService {
    private readonly hasIndexedDb = typeof indexedDB !== 'undefined';
    constructor(
        @Optional() private readonly auth: AuthService | null = null,
        @Optional() private readonly context: HouseholdContextService | null = null,
    ) { }

    async getItems(): Promise<ShoppingItem[]> {
        const household = this.activeHousehold();
        if (household) return this.getHouseholdItems(household.id);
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

        const household = this.activeHousehold();
        if (household) {
            const client = this.requireClient();
            const { data, error } = await client
                .from('shopping_items')
                .insert({
                    household_id: household.id,
                    title: capitalizeTodoTitle(trimmed),
                    category_id: categoryId,
                    position: 0,
                    checked: false,
                })
                .select('id, household_id, title, category_id, position, checked, created_at');
            if (error || !Array.isArray(data) || data.length !== 1) {
                throw new ShoppingDataError('needs-connection');
            }
            return this.getHouseholdItems(household.id);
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
        const household = this.activeHousehold();
        if (household) {
            const items = await this.getHouseholdItems(household.id);
            const categoryItems = items.filter((item) => item.categoryId === categoryId);
            const orderedIds = new Set(orderedItemIds);
            if (
                orderedIds.size !== categoryItems.length
                || orderedItemIds.length !== categoryItems.length
                || categoryItems.some((item) => !orderedIds.has(item.id))
            ) {
                throw new Error('Reordered items must contain every item in the selected category exactly once.');
            }

            const client = this.requireClient();
            const { error } = await client.rpc('reorder_household_shopping_items', {
                p_household_id: household.id,
                p_category_id: categoryId,
                p_ordered_item_ids: orderedItemIds,
            });
            if (error) throw new ShoppingDataError('needs-connection');
            return this.getHouseholdItems(household.id);
        }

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
        const household = this.activeHousehold();
        if (household) {
            const items = await this.getHouseholdItems(household.id);
            const item = items.find((candidate) => candidate.id === id);
            if (!item) return items;
            const client = this.requireClient();
            const { data, error } = await client
                .from('shopping_items')
                .update({ checked: !item.checked })
                .eq('household_id', household.id)
                .eq('id', id)
                .select('id');
            if (error || !Array.isArray(data) || data.length !== 1) {
                throw new ShoppingDataError('needs-connection');
            }
            return this.getHouseholdItems(household.id);
        }

        const items = await this.getItems();
        const updated = items.map((item) => item.id === id ? { ...item, checked: !item.checked } : item);
        return this.saveItems(updated);
    }

    async clearChecked(): Promise<ShoppingItem[]> {
        const household = this.activeHousehold();
        if (household) {
            const items = await this.getHouseholdItems(household.id);
            if (!items.some((item) => item.checked)) return items;
            const client = this.requireClient();
            const { error } = await client
                .from('shopping_items')
                .delete()
                .eq('household_id', household.id)
                .eq('checked', true);
            if (error) throw new ShoppingDataError('needs-connection');
            return this.getHouseholdItems(household.id);
        }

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

    private activeHousehold(): { kind: 'household'; id: string; name: string } | null {
        if (!this.context) return null;
        const active = this.context.activeContext();
        if (active.kind !== 'household') return null;
        if (!this.context.memberships().some((membership) => membership.id === active.id)) {
            this.context.reconcileRemovedMembership(active.id);
            throw new ShoppingDataError('unavailable-membership');
        }
        return active;
    }

    private requireClient(): NonNullable<AuthService['client']> {
        if (!this.auth) throw new ShoppingDataError('needs-connection');
        return this.auth.client;
    }

    private async getHouseholdItems(householdId: string): Promise<ShoppingItem[]> {
        const client = this.requireClient();
        const { data, error } = await client
            .from('shopping_items')
            .select('id, household_id, title, category_id, position, checked, created_at')
            .eq('household_id', householdId)
            .order('category_id', { ascending: true })
            .order('position', { ascending: true })
            .order('created_at', { ascending: false });
        if (error || !Array.isArray(data)) throw new ShoppingDataError('needs-connection');

        return data.flatMap((row) => {
            if (!row || typeof row !== 'object') return [];
            const record = row as Record<string, unknown>;
            if (record['household_id'] !== householdId) return [];
            const categoryId = record['category_id'];
            if (typeof categoryId !== 'string' || ![
                'groceries', 'hygiene', 'hardware', 'household', 'car', 'online',
            ].includes(categoryId)) return [];
            return [{
                id: String(record['id']),
                title: String(record['title']),
                categoryId: categoryId as ShoppingCategoryId,
                checked: record['checked'] === true,
                createdAt: String(record['created_at']),
            }];
        });
    }
}
