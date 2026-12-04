import { Injectable, Optional } from '@angular/core';
import { createStore, get, set } from 'idb-keyval';

import { ShoppingCategoryId, ShoppingItem } from '../models/shopping.model';
import { capitalizeTodoTitle } from '../utils/todo-title.utils';
import { AuthService } from './auth.service';
import { HouseholdContextService, HouseholdSelectionStatus } from './household-context.service';

const toBuyStore = createStore('our-life-to-buy-db', 'to-buy-store');
const toBuyKey = 'shopping-items';

export type ShoppingDataErrorReason = 'needs-connection' | 'unavailable-membership';

export type ShoppingReadResult =
    | { source: 'personal' | 'live'; items: ShoppingItem[] }
    | { source: 'cached'; items: ShoppingItem[]; cachedAt: string };

type ShoppingSnapshot = { items: ShoppingItem[]; cachedAt: string };
const SHOPPING_CACHE_FRESHNESS_MS = 7 * 24 * 60 * 60 * 1000;
const shoppingSnapshotKeyPrefix = 'household-shopping:';

export class ShoppingDataError extends Error {
    constructor(readonly reason: ShoppingDataErrorReason, readonly originalCause?: unknown) {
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

    async getItems(): Promise<ShoppingReadResult> {
        const household = this.activeHousehold();
        if (household) return this.getHouseholdItemsRead(household);
        if (!this.hasIndexedDb) {
            return { source: 'personal', items: [] };
        }

        const items = await get<ShoppingItem[]>(toBuyKey, toBuyStore);
        return { source: 'personal', items: items ?? [] };
    }

    async addItem(title: string, categoryId: ShoppingCategoryId): Promise<ShoppingItem[]> {
        const trimmed = title.trim();
        if (!trimmed) {
            return this.readItems();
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

        const items = await this.readItems();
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

        const items = await this.readItems();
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

        const items = await this.readItems();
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

        const items = await this.readItems();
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
        const selectionStatus = (this.context as HouseholdContextService & {
            selectionStatus?: () => HouseholdSelectionStatus;
        }).selectionStatus?.();
        if (selectionStatus !== 'unverified'
            && !this.context.memberships().some((membership) => membership.id === active.id)) {
            this.context.reconcileRemovedMembership(active.id);
            throw new ShoppingDataError('unavailable-membership');
        }
        return active;
    }

    private requireClient(): NonNullable<AuthService['client']> {
        if (!this.auth) throw new ShoppingDataError('needs-connection');
        return this.auth.client;
    }

    private async readItems(): Promise<ShoppingItem[]> {
        return (await this.getItems()).items;
    }

    private snapshotKey(householdId: string): string {
        const accountId = this.auth?.user()?.id ?? 'signed-out';
        return `${shoppingSnapshotKeyPrefix}${accountId}:${householdId}:shopping-items`;
    }

    private async getHouseholdItemsRead(
        household: { kind: 'household'; id: string; name: string },
    ): Promise<ShoppingReadResult> {
        const key = this.snapshotKey(household.id);
        try {
            const items = await this.getHouseholdItems(household.id);
            await set(key, {
                items,
                cachedAt: new Date().toISOString(),
            } satisfies ShoppingSnapshot, toBuyStore);
            return { source: 'live', items };
        } catch (error) {
            if (!this.isNetworkError(error)) throw new ShoppingDataError('needs-connection');
            const snapshot = await get<ShoppingSnapshot>(key, toBuyStore);
            if (snapshot && Date.now() - new Date(snapshot.cachedAt).getTime() <= SHOPPING_CACHE_FRESHNESS_MS) {
                return { source: 'cached', items: snapshot.items, cachedAt: snapshot.cachedAt };
            }
            throw new ShoppingDataError('needs-connection');
        }
    }

    private isNetworkError(error: unknown): boolean {
        if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
        if (error instanceof ShoppingDataError) {
            if (error.originalCause) return this.isNetworkError(error.originalCause);
            return false;
        }
        if (!error || typeof error !== 'object') return false;
        const record = error as Record<string, unknown>;
        const message = typeof record['message'] === 'string' ? record['message'].toLowerCase() : '';
        return record['status'] === 0
            || message.includes('offline')
            || message.includes('network')
            || message.includes('fetch')
            || message.includes('connection');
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
        if (error || !Array.isArray(data)) throw new ShoppingDataError('needs-connection', error);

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
