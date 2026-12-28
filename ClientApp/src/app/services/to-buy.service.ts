import { Injectable, Optional } from '@angular/core';
import { createStore, get, set } from 'idb-keyval';

import { ShoppingCategoryId, ShoppingItem } from '../models/shopping.model';
import { householdSyncVersion, resolveScopedAccess, ScopedAccess, ScopedDataError, ScopedReadResult } from '../utils/scoped-data.utils';
import { capitalizeTodoTitle } from '../utils/todo-title.utils';
import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';
import { HouseholdSyncEngine, SyncEntity } from './household-sync-engine';

const toBuyStore = createStore('our-life-to-buy-db', 'to-buy-store');
const toBuyKey = 'shopping-items';

export interface ShoppingItemChanges {
    title?: string;
    categoryId?: ShoppingCategoryId;
}

const shoppingCategoryIds: ShoppingCategoryId[] = [
    'groceries', 'hygiene', 'health', 'hardware', 'household', 'car', 'online',
];

function isShoppingCategoryId(value: unknown): value is ShoppingCategoryId {
    return typeof value === 'string' && shoppingCategoryIds.some((categoryId) => categoryId === value);
}

type HouseholdAccess = Extract<ScopedAccess, { kind: 'household' }>;

@Injectable({ providedIn: 'root' })
export class ToBuyService {
    private readonly hasIndexedDb = typeof indexedDB !== 'undefined';
    constructor(
        @Optional() private readonly auth: AuthService | null = null,
        @Optional() private readonly context: HouseholdContextService | null = null,
        @Optional() private readonly syncEngine: HouseholdSyncEngine | null = null,
    ) { }

    /** Household sync attempts settled so far; always 0 for Personal context. */
    readonly syncVersion = householdSyncVersion(() => this.context, () => this.syncEngine);

    async getItems(): Promise<ScopedReadResult<ShoppingItem>> {
        const access = resolveScopedAccess(this.context, this.auth, this.syncEngine);
        if (access.kind === 'household') {
            const entities = await access.engine.read(access.scope, 'shopping_item');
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

        const access = resolveScopedAccess(this.context, this.auth, this.syncEngine);
        if (access.kind === 'household') {
            await access.engine.create(access.scope, 'shopping_item', {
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
        const access = resolveScopedAccess(this.context, this.auth, this.syncEngine);
        if (access.kind === 'household') {
            const entity = await this.findSyncEntity(access, id);
            if (!entity) return (await this.getItems()).items;
            const updates = await this.changedItemFields(access, entity, changes);
            if (updates.length === 0) return (await this.getItems()).items;

            await Promise.all(updates.map(([field, value]) =>
                access.engine.patch(access.scope, 'shopping_item', id, field, value),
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
        const access = resolveScopedAccess(this.context, this.auth, this.syncEngine);
        if (access.kind === 'household') {
            await access.engine.delete(access.scope, 'shopping_item', id);
            return (await this.getItems()).items;
        }

        const items = await this.readItems();
        return this.saveItems(items.filter((item) => item.id !== id));
    }

    async reorderItems(categoryId: ShoppingCategoryId, orderedItemIds: string[]): Promise<ShoppingItem[]> {
        const access = resolveScopedAccess(this.context, this.auth, this.syncEngine);
        if (access.kind === 'household') {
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

            await Promise.all(orderedItemIds.map((id, position) =>
                access.engine.patch(access.scope, 'shopping_item', id, 'position', position),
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
        const access = resolveScopedAccess(this.context, this.auth, this.syncEngine);
        if (access.kind === 'household') {
            const items = (await this.getItems()).items;
            const item = items.find((candidate) => candidate.id === id);
            if (!item) return items;
            await access.engine.patch(
                access.scope,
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
        const access = resolveScopedAccess(this.context, this.auth, this.syncEngine);
        if (access.kind === 'household') {
            const items = (await this.getItems()).items.filter((item) => item.checked);
            await Promise.all(items.map((item) => access.engine.delete(
                access.scope,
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

    private async readItems(): Promise<ShoppingItem[]> {
        return (await this.getItems()).items;
    }

    private async findSyncEntity(
        access: HouseholdAccess,
        localId: string,
    ): Promise<SyncEntity | null> {
        const entities = await access.engine.read(access.scope, 'shopping_item');
        return entities.find((entity) => entity.localId === localId) ?? null;
    }

    private async changedItemFields(
        access: HouseholdAccess,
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
            updates.push(['position', await this.nextCategoryPosition(access, changes.categoryId)]);
        }
        return updates;
    }

    private async nextCategoryPosition(
        access: HouseholdAccess,
        categoryId: ShoppingCategoryId,
    ): Promise<number> {
        const entities = await access.engine.read(access.scope, 'shopping_item');
        const positions = entities
            .filter((entity) => entity.fields['categoryId'] === categoryId)
            .map((entity) => Number(entity.fields['position'] ?? 0));
        return positions.reduce((highest, position) => Math.max(highest, position), -1) + 1;
    }

    private mapSyncItem(entity: SyncEntity): ShoppingItem {
        const fields = entity.fields;
        const categoryId = fields['categoryId'];
        if (!isShoppingCategoryId(categoryId)) {
            throw new ScopedDataError('needs-connection');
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
