import { Component, computed, effect, inject, signal } from '@angular/core';

import { PointerReorderDirective } from '../../directives/pointer-reorder.directive';
import { ShoppingCategoryId, shoppingCategories, ShoppingItem } from '../../models/shopping.model';
import { HouseholdContextService } from '../../services/household-context.service';
import { ShoppingDataError, ToBuyService } from '../../services/to-buy.service';
import { ReorderDrop, reorderItemByOffset, reorderItemRelativeTo } from '../../utils/reorder.utils';
import { mergeSyncState } from '../../utils/sync-feedback.utils';
import { SyncStatusComponent } from '../sync-status/sync-status';

@Component({
    selector: 'app-to-buy-page',
    standalone: true,
    imports: [PointerReorderDirective, SyncStatusComponent],
    templateUrl: './to-buy-page.html',
    styleUrl: './to-buy-page.css',
})
export class ToBuyPageComponent {
    private readonly toBuyService = inject(ToBuyService);
    private readonly context = inject(HouseholdContextService);
    private loadRevision = 0;
    protected readonly shoppingCategories = shoppingCategories;
    protected readonly items = signal<ShoppingItem[]>([]);
    protected readonly draft = signal('');
    protected readonly categoryDraft = signal<ShoppingCategoryId>('groceries');
    protected readonly openDrawers = signal<Record<string, boolean>>({ groceries: true });
    protected readonly keyboardPickedUpItemId = signal<string | null>(null);
    protected readonly reorderAnnouncement = signal('');
    protected readonly loading = signal(false);
    protected readonly error = signal<string | null>(null);
    protected readonly cachedAt = signal<string | null>(null);
    private keyboardReorderSnapshot: ShoppingItem[] | null = null;

    protected readonly visibleCategories = computed(() =>
        shoppingCategories.filter((category) =>
            this.items().some((item) => item.categoryId === category.id),
        ),
    );

    constructor() {
        effect(() => {
            this.context.activeContext();
            void this.loadItems();
        });
        effect(() => {
            const version = this.toBuyService.syncVersion();
            if (version === 0) return;
            void this.refreshSyncState();
        });
    }

    protected itemsForCategory(categoryId: ShoppingCategoryId): ShoppingItem[] {
        return this.items().filter((item) => item.categoryId === categoryId);
    }

    protected uncheckedCount(categoryId: ShoppingCategoryId): number {
        return this.itemsForCategory(categoryId).filter((item) => !item.checked).length;
    }

    protected isDrawerOpen(categoryId: ShoppingCategoryId): boolean {
        return !!this.openDrawers()[categoryId];
    }

    protected async onGlobalAdd(): Promise<void> {
        const value = this.draft().trim();
        if (!value) return;

        try {
            const items = await this.toBuyService.addItem(value, this.categoryDraft());
            this.items.set(items);
            this.draft.set('');
            this.openDrawers.update((current) => ({ ...current, [this.categoryDraft()]: true }));
            this.error.set(null);
        } catch (error) {
            this.setError(error);
        }
    }

    protected updateCategoryDraft(value: string): void {
        this.categoryDraft.set(value as ShoppingCategoryId);
    }

    protected toggleDrawer(categoryId: ShoppingCategoryId): void {
        this.openDrawers.update((current) => ({
            ...current,
            [categoryId]: !this.isDrawerOpen(categoryId),
        }));
    }

    protected async toggleItem(id: string): Promise<void> {
        try {
            this.items.set(await this.toBuyService.toggleChecked(id));
            this.error.set(null);
        } catch (error) {
            this.setError(error);
        }
    }

    protected async clearChecked(): Promise<void> {
        try {
            this.items.set(await this.toBuyService.clearChecked());
            this.error.set(null);
        } catch (error) {
            this.setError(error);
        }
    }

    protected handlePointerReorder(drop: ReorderDrop, categoryId: ShoppingCategoryId): void {
        void this.moveItem(drop.draggedId, drop.targetId, categoryId, drop.position);
    }

    protected handleReorderKeydown(event: KeyboardEvent, id: string, categoryId: ShoppingCategoryId): void {
        if (event.key === ' ') {
            event.preventDefault();
            if (this.keyboardPickedUpItemId() === id) {
                void this.dropKeyboardReorder(id, categoryId);
            } else {
                this.pickUpItem(id, categoryId);
            }
        } else if (this.keyboardPickedUpItemId() === id) {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                this.moveItemPreview(id, categoryId, event.key === 'ArrowUp' ? -1 : 1);
            } else if (event.key === 'Escape') {
                event.preventDefault();
                this.cancelKeyboardReorder();
            }
        }
    }

    private pickUpItem(id: string, categoryId: ShoppingCategoryId): void {
        this.keyboardReorderSnapshot = [...this.items()];
        this.keyboardPickedUpItemId.set(id);
        const item = this.itemsForCategory(categoryId).find((candidate) => candidate.id === id);
        if (item) {
            const position = this.itemsForCategory(categoryId).findIndex((candidate) => candidate.id === id) + 1;
            this.reorderAnnouncement.set(`${item.title} picked up, position ${position} of ${this.itemsForCategory(categoryId).length}`);
        }
    }

    private moveItemPreview(id: string, categoryId: ShoppingCategoryId, offset: number): void {
        const categoryItems = this.itemsForCategory(categoryId);
        const reordered = reorderItemByOffset(categoryItems, (item) => item.id, id, offset);
        const from = categoryItems.findIndex((item) => item.id === id);
        const to = reordered.findIndex((item) => item.id === id);
        if (from < 0 || from === to) return;

        const item = reordered[to];
        this.applyCategoryOrder(categoryId, reordered);
        this.reorderAnnouncement.set(`${item.title} moved to position ${to + 1} of ${reordered.length}`);
    }

    private async dropKeyboardReorder(id: string, categoryId: ShoppingCategoryId): Promise<void> {
        const item = this.itemsForCategory(categoryId).find((candidate) => candidate.id === id);
        try {
            await this.persistItemOrder(categoryId);
            if (item) {
                const position = this.itemsForCategory(categoryId).findIndex((candidate) => candidate.id === id) + 1;
                this.reorderAnnouncement.set(`${item.title} moved to position ${position} of ${this.itemsForCategory(categoryId).length}`);
            }
        } finally {
            this.keyboardPickedUpItemId.set(null);
            this.keyboardReorderSnapshot = null;
        }
    }

    private cancelKeyboardReorder(): void {
        if (this.keyboardReorderSnapshot) {
            this.items.set(this.keyboardReorderSnapshot);
        }
        this.keyboardPickedUpItemId.set(null);
        this.keyboardReorderSnapshot = null;
        this.reorderAnnouncement.set('Reordering cancelled');
    }

    private async moveItem(
        draggedId: string,
        targetId: string,
        categoryId: ShoppingCategoryId,
        position: ReorderDrop['position'],
    ): Promise<void> {
        const categoryItems = this.itemsForCategory(categoryId);
        const reordered = reorderItemRelativeTo(categoryItems, (item) => item.id, draggedId, targetId, position);
        const from = categoryItems.findIndex((item) => item.id === draggedId);
        const to = reordered.findIndex((item) => item.id === draggedId);
        if (from < 0 || from === to) return;

        const item = reordered[to];
        const snapshot = [...this.items()];
        this.applyCategoryOrder(categoryId, reordered);
        try {
            await this.persistItemOrder(categoryId);
            this.reorderAnnouncement.set(`${item.title} moved to position ${to + 1} of ${reordered.length}`);
        } catch {
            this.items.set(snapshot);
        }
    }

    private applyCategoryOrder(categoryId: ShoppingCategoryId, orderedItems: ShoppingItem[]): void {
        let nextCategoryIndex = 0;
        this.items.update((items) => items.map((item) => item.categoryId === categoryId
            ? orderedItems[nextCategoryIndex++]
            : item));
    }

    private async persistItemOrder(categoryId: ShoppingCategoryId): Promise<void> {
        try {
            const reordered = await this.toBuyService.reorderItems(
                categoryId,
                this.itemsForCategory(categoryId).map((item) => item.id),
            );
            this.items.set(reordered);
            this.error.set(null);
        } catch (error) {
            if (this.keyboardReorderSnapshot) {
                this.items.set(this.keyboardReorderSnapshot);
            }
            this.setError(error);
            throw error;
        }
    }

    /**
     * Refreshes only the sync status fields after a settled sync attempt, so drawers,
     * checked previews, and item order stay untouched.
     */
    private async refreshSyncState(): Promise<void> {
        try {
            const result = await this.toBuyService.getItems();
            const fresh = Array.isArray(result) ? result : result.items;
            this.items.update((items) => mergeSyncState(items, fresh));
        } catch {
            // Keep the visible items; the next settled sync attempt refreshes the status again.
        }
    }

    private async loadItems(): Promise<void> {
        const revision = ++this.loadRevision;
        this.loading.set(true);
        this.items.set([]);
        try {
            const result = await this.toBuyService.getItems();
            const items = Array.isArray(result) ? result : result.items;
            if (revision !== this.loadRevision) return;
            this.items.set(items);
            this.cachedAt.set(!Array.isArray(result) && result.source === 'cached' ? result.cachedAt : null);
            this.error.set(null);
        } catch (error) {
            if (revision !== this.loadRevision) return;
            this.items.set([]);
            this.setError(error);
        } finally {
            if (revision === this.loadRevision) this.loading.set(false);
        }
    }

    private setError(error: unknown): void {
        if (error instanceof ShoppingDataError) {
            this.error.set(error.reason === 'unavailable-membership'
                ? 'This Household membership is no longer available.'
                : 'Could not connect to Household data.');
            return;
        }
        this.error.set('Could not connect to Household data.');
    }
}
