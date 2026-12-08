import { Injectable, Optional, computed } from '@angular/core';
import { createStore, get, set } from 'idb-keyval';

import { ShoppingCategoryId, ShoppingItem } from '../models/shopping.model';
import { capitalizeTodoTitle } from '../utils/todo-title.utils';
import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';
import { HouseholdSyncEngine, SyncEntity, SyncScope } from './household-sync-engine';

const toBuyStore = createStore('our-life-to-buy-db', 'to-buy-store');
const toBuyKey = 'shopping-items';

export type ShoppingDataErrorReason = 'needs-connection' | 'unavailable-membership';

export interface ShoppingItemChanges {
    title?: string;
    categoryId?: ShoppingCategoryId;
}

export type ShoppingReadResult =
    | { source: 'personal' | 'local' | 'live'; items: ShoppingItem[] }
    | { source: 'cached'; items: ShoppingItem[]; cachedAt: string };

const shoppingCategoryIds: ShoppingCategoryId[] = [
    'groceries', 'hygiene', 'hardware', 'household', 'car', 'online',
];

function isShoppingCategoryId(value: unknown): value is ShoppingCategoryId {
    return typeof value === 'string' && shoppingCategoryIds.some((categoryId) => categoryId === value);
}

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
        @Optional() private readonly syncEngine: HouseholdSyncEngine | null = null,
    ) { }

    /** Household sync attempts settled so far; always 0 for Personal context. */
    readonly syncVersion = computed(() => {
        const active = this.context?.activeContext();
        if (active?.kind !== 'household') return 0;
        return this.syncEngine?.syncVersion() ?? 0;
    });

    async getItems(): Promise<ShoppingReadResult> {
        const household = this.activeHousehold();
        if (household) {
            const entities = await this.syncEngineOrThrow().read(this.syncScope(household.id), 'shopping_item');
            return {
                source: 'local',
                items: entities
                    .sort((left, right) =>
                        String(left.fields['categoryId']).localeCompare(String(right.fields['categoryId']))
                        || Number(left.fields['position'] ?? 0) - Number(right.fields['position'] ?? 0)
                        || String(right.fields['createdAt'] ?? '').localeCompare(String(left.fields['createdAt'] ?? '')),
                    )
                    .map((entity) => this.mapSyncItem(entity)),
            };
        }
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
            await this.syncEngineOrThrow().create(this.syncScope(household.id), 'shopping_item', {
                title: capitalizeTodoTitle(trimmed),
                categoryId,
                position: 0,
                checked: false,
                createdAt: new Date().toISOString(),
            });
            return (await this.getItems()).items;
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

    async updateItem(id: string, changes: ShoppingItemChanges): Promise<ShoppingItem[]> {
        const household = this.activeHousehold();
        if (household) {
            const entity = await this.findSyncEntity(household.id, id);
            if (!entity) return (await this.getItems()).items;
            const updates = await this.changedItemFields(household.id, entity, changes);
            if (updates.length === 0) return (await this.getItems()).items;

            const engine = this.syncEngineOrThrow();
            const syncScope = this.syncScope(household.id);
            await Promise.all(updates.map(([field, value]) =>
                engine.patch(syncScope, 'shopping_item', id, field, value),
            ));
            return (await this.getItems()).items;
        }

        const items = await this.readItems();
        const index = items.findIndex((item) => item.id === id);
        if (index < 0) return items;

        const current = items[index];
        const title = changes.title === undefined
            ? current.title
            : capitalizeTodoTitle(changes.title.trim()) || current.title;
        const categoryId = changes.categoryId ?? current.categoryId;
        if (title === current.title && categoryId === current.categoryId) return items;

        const updated: ShoppingItem = { ...current, title, categoryId };
        const remaining = items.filter((_, position) => position !== index);
        if (categoryId === current.categoryId) {
            remaining.splice(index, 0, updated);
            return this.saveItems(remaining);
        }
        return this.saveItems([...remaining, updated]);
    }

    async deleteItem(id: string): Promise<ShoppingItem[]> {
        const household = this.activeHousehold();
        if (household) {
            await this.syncEngineOrThrow().delete(this.syncScope(household.id), 'shopping_item', id);
            return (await this.getItems()).items;
        }

        const items = await this.readItems();
        return this.saveItems(items.filter((item) => item.id !== id));
    }

    async reorderItems(categoryId: ShoppingCategoryId, orderedItemIds: string[]): Promise<ShoppingItem[]> {
        const household = this.activeHousehold();
        if (household) {
            const items = (await this.getItems()).items;
            const categoryItems = items.filter((item) => item.categoryId === categoryId);
            const orderedIds = new Set(orderedItemIds);
            if (
                orderedIds.size !== categoryItems.length
                || orderedItemIds.length !== categoryItems.length
                || categoryItems.some((item) => !orderedIds.has(item.id))
            ) {
                throw new Error('Reordered items must contain every item in the selected category exactly once.');
            }

            const engine = this.syncEngineOrThrow();
            const syncScope = this.syncScope(household.id);
            await Promise.all(orderedItemIds.map((id, position) =>
                engine.patch(syncScope, 'shopping_item', id, 'position', position),
            ));
            return (await this.getItems()).items;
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
            const items = (await this.getItems()).items;
            const item = items.find((candidate) => candidate.id === id);
            if (!item) return items;
            await this.syncEngineOrThrow().patch(
                this.syncScope(household.id),
                'shopping_item',
                id,
                'checked',
                !item.checked,
            );
            return (await this.getItems()).items;
        }

        const items = await this.readItems();
        const updated = items.map((item) => item.id === id ? { ...item, checked: !item.checked } : item);
        return this.saveItems(updated);
    }

    async clearChecked(): Promise<ShoppingItem[]> {
        const household = this.activeHousehold();
        if (household) {
            const items = (await this.getItems()).items.filter((item) => item.checked);
            await Promise.all(items.map((item) => this.syncEngineOrThrow().delete(
                this.syncScope(household.id),
                'shopping_item',
                item.id,
            )));
            return (await this.getItems()).items;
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
        const selectionStatus = this.context.selectionStatus?.();
        if (selectionStatus !== 'unverified'
            && !this.context.memberships().some((membership) => membership.id === active.id)) {
            this.context.reconcileRemovedMembership(active.id);
            throw new ShoppingDataError('unavailable-membership');
        }
        return active;
    }

    private syncEngineOrThrow(): HouseholdSyncEngine {
        if (!this.syncEngine) throw new ShoppingDataError('needs-connection');
        return this.syncEngine;
    }

    private async readItems(): Promise<ShoppingItem[]> {
        return (await this.getItems()).items;
    }

    private syncScope(householdId: string): SyncScope {
        const accountId = this.auth?.user()?.id;
        if (!accountId) throw new ShoppingDataError('needs-connection');
        return { accountId, householdId };
    }

    private async findSyncEntity(householdId: string, localId: string): Promise<SyncEntity | null> {
        const entities = await this.syncEngineOrThrow().read(this.syncScope(householdId), 'shopping_item');
        return entities.find((entity) => entity.localId === localId) ?? null;
    }

    private async changedItemFields(
        householdId: string,
        entity: SyncEntity,
        changes: ShoppingItemChanges,
    ): Promise<Array<[string, unknown]>> {
        const fields = entity.fields;
        const updates: Array<[string, unknown]> = [];
        if (changes.title !== undefined) {
            const title = capitalizeTodoTitle(changes.title.trim());
            if (title !== '' && title !== String(fields['title'] ?? '')) updates.push(['title', title]);
        }
        if (changes.categoryId !== undefined && changes.categoryId !== fields['categoryId']) {
            updates.push(['categoryId', changes.categoryId]);
            updates.push(['position', await this.nextCategoryPosition(householdId, changes.categoryId)]);
        }
        return updates;
    }

    private async nextCategoryPosition(
        householdId: string,
        categoryId: ShoppingCategoryId,
    ): Promise<number> {
        const entities = await this.syncEngineOrThrow().read(this.syncScope(householdId), 'shopping_item');
        const positions = entities
            .filter((entity) => entity.fields['categoryId'] === categoryId)
            .map((entity) => Number(entity.fields['position'] ?? 0));
        return positions.reduce((highest, position) => Math.max(highest, position), -1) + 1;
    }

    private mapSyncItem(entity: SyncEntity): ShoppingItem {
        const fields = entity.fields;
        const categoryId = fields['categoryId'];
        if (!isShoppingCategoryId(categoryId)) {
            throw new ShoppingDataError('needs-connection');
        }
        return {
            id: entity.localId,
            title: String(fields['title'] ?? ''),
            categoryId,
            checked: fields['checked'] === true,
            createdAt: typeof fields['createdAt'] === 'string'
                ? fields['createdAt']
                : new Date().toISOString(),
            syncStatus: entity.syncStatus,
        };
    }

}
