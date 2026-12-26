import { Component, computed, effect, inject, OnDestroy, signal, untracked } from '@angular/core';

import { PointerReorderDirective } from '../../directives/pointer-reorder.directive';
import { SwipeToDeleteDirective } from '../../directives/swipe-to-delete.directive';
import { ShoppingCategoryId, shoppingCategories, ShoppingItem } from '../../models/shopping.model';
import { HouseholdContextService } from '../../services/household-context.service';
import { StartupLoadingService } from '../../services/startup-loading.service';
import { ShoppingDataError, ToBuyService } from '../../services/to-buy.service';
import { ReorderDrop, reorderItemByOffset, reorderItemRelativeTo } from '../../utils/reorder.utils';
import { mergeSyncState } from '../../utils/sync-feedback.utils';
import { SyncStatusComponent } from '../sync-status/sync-status';

const removalWindowMs = 3000;

@Component({
    selector: 'app-to-buy-page',
    standalone: true,
    imports: [PointerReorderDirective, SwipeToDeleteDirective, SyncStatusComponent],
    templateUrl: './to-buy-page.html',
    styleUrl: './to-buy-page.css',
})
export class ToBuyPageComponent implements OnDestroy {
    private readonly toBuyService = inject(ToBuyService);
    private readonly context = inject(HouseholdContextService);
    private readonly startupLoading = inject(StartupLoadingService);
    private readRevision = 0;
    private loadedContextKey: string | null = null;
    protected readonly shoppingCategories = shoppingCategories;
    protected readonly items = signal<ShoppingItem[]>([]);
    protected readonly draft = signal('');
    protected readonly categoryDraft = signal<ShoppingCategoryId>('groceries');
    protected readonly openDrawers = signal<Record<string, boolean>>({ groceries: true });
    protected readonly keyboardPickedUpItemId = signal<string | null>(null);
    protected readonly announcement = signal('');
    protected readonly pendingRemoval = signal<{ id: string; title: string } | null>(null);
    protected readonly loading = signal(true);
    protected readonly error = signal<string | null>(null);
    private readonly hiddenItemIds = signal<ReadonlySet<string>>(new Set());
    private removalTimer: ReturnType<typeof setTimeout> | null = null;
    private keyboardReorderSnapshot: ShoppingItem[] | null = null;

    protected readonly visibleItems = computed(() => {
        const hidden = this.hiddenItemIds();
        return hidden.size === 0
            ? this.items()
            : this.items().filter((item) => !hidden.has(item.id));
    });

    protected readonly visibleCategories = computed(() =>
        shoppingCategories.filter((category) =>
            this.visibleItems().some((item) => item.categoryId === category.id),
        ),
    );

    constructor() {
        effect(() => this.startupLoading.report(this.loading()));
        effect(() => {
            const contextKey = this.contextKey();
            if (this.loadedContextKey === contextKey) return;
            this.loadedContextKey = contextKey;
            untracked(() => void this.loadItems());
        });
        effect(() => {
            const version = this.toBuyService.syncVersion();
            if (version === 0) return;
            void this.refreshSyncState();
        });
        effect(() => {
            const version = this.context.refreshVersion();
            if (version === 0) return;
            untracked(() => void this.reloadItemsAfterRefresh());
        });
    }

    ngOnDestroy(): void {
        const removal = this.pendingRemoval();
        if (!removal) return;
        this.clearRemovalTimer();
        this.pendingRemoval.set(null);
        void this.toBuyService.deleteItem(removal.id).catch(() => undefined);
    }

    protected itemsForCategory(categoryId: ShoppingCategoryId): ShoppingItem[] {
        return this.visibleItems().filter((item) => item.categoryId === categoryId);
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
            this.readRevision++;
            this.loading.set(false);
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
            this.readRevision++;
            this.error.set(null);
        } catch (error) {
            this.setError(error);
        }
    }

    protected async requestRemoval(item: ShoppingItem): Promise<void> {
        await this.commitRemovalIfOpen();
        this.pendingRemoval.set({ id: item.id, title: item.title });
        this.hiddenItemIds.update((hidden) => new Set(hidden).add(item.id));
        this.removalTimer = setTimeout(() => void this.commitRemovalIfOpen(), removalWindowMs);
    }

    protected undoRemoval(): void {
        const removal = this.pendingRemoval();
        if (!removal) return;
        this.clearRemovalTimer();
        this.hiddenItemIds.update((hidden) => {
            const next = new Set(hidden);
            next.delete(removal.id);
            return next;
        });
        this.announcement.set(`Restored ${removal.title}`);
        this.pendingRemoval.set(null);
    }

    /** Applies the pending removal, if any, through the existing delete path. */
    protected async commitRemovalIfOpen(): Promise<boolean> {
        const removal = this.pendingRemoval();
        if (!removal) return false;
        this.clearRemovalTimer();
        this.hiddenItemIds.update((hidden) => {
            const next = new Set(hidden);
            next.delete(removal.id);
            return next;
        });
        this.pendingRemoval.set(null);
        try {
            this.items.set(await this.toBuyService.deleteItem(removal.id));
            this.readRevision++;
            this.error.set(null);
            return true;
        } catch (error) {
            this.setError(error);
            return false;
        }
    }

    private discardRemovalWindow(): void {
        this.clearRemovalTimer();
        this.hiddenItemIds.set(new Set());
        this.pendingRemoval.set(null);
    }

    private clearRemovalTimer(): void {
        if (this.removalTimer === null) return;
        clearTimeout(this.removalTimer);
        this.removalTimer = null;
    }

    protected async clearChecked(): Promise<void> {
        await this.commitRemovalIfOpen();
        try {
            this.items.set(await this.toBuyService.clearChecked());
            this.readRevision++;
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
            this.announcement.set(`${item.title} picked up, position ${position} of ${this.itemsForCategory(categoryId).length}`);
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
        this.announcement.set(`${item.title} moved to position ${to + 1} of ${reordered.length}`);
    }

    private async dropKeyboardReorder(id: string, categoryId: ShoppingCategoryId): Promise<void> {
        const item = this.itemsForCategory(categoryId).find((candidate) => candidate.id === id);
        const orderedIds = this.itemsForCategory(categoryId).map((candidate) => candidate.id);
        try {
            await this.persistItemOrder(categoryId, orderedIds);
            if (item) {
                const position = this.itemsForCategory(categoryId).findIndex((candidate) => candidate.id === id) + 1;
                this.announcement.set(`${item.title} moved to position ${position} of ${this.itemsForCategory(categoryId).length}`);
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
        this.announcement.set('Reordering cancelled');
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
        const pendingId = this.pendingRemoval()?.id;
        const snapshot = [...this.items()];
        this.applyCategoryOrder(categoryId, reordered);
        try {
            await this.persistItemOrder(categoryId, reordered.map((candidate) => candidate.id));
            this.announcement.set(`${item.title} moved to position ${to + 1} of ${reordered.length}`);
        } catch {
            this.items.set(pendingId && !this.items().some((candidate) => candidate.id === pendingId)
                ? snapshot.filter((candidate) => candidate.id !== pendingId)
                : snapshot);
        }
    }

    private applyCategoryOrder(categoryId: ShoppingCategoryId, orderedItems: ShoppingItem[]): void {
        const hidden = this.hiddenItemIds();
        let nextCategoryIndex = 0;
        this.items.update((items) => items.map((item) => item.categoryId === categoryId && !hidden.has(item.id)
            ? orderedItems[nextCategoryIndex++]
            : item));
    }

    private async persistItemOrder(categoryId: ShoppingCategoryId, orderedItemIds: string[]): Promise<void> {
        const pendingId = this.pendingRemoval()?.id;
        await this.commitRemovalIfOpen();
        try {
            const reordered = await this.toBuyService.reorderItems(categoryId, orderedItemIds);
            this.items.set(reordered);
            this.readRevision++;
            this.error.set(null);
        } catch (error) {
            if (this.keyboardReorderSnapshot) {
                const removed = pendingId !== undefined
                    && !this.items().some((item) => item.id === pendingId);
                this.items.set(removed
                    ? this.keyboardReorderSnapshot.filter((item) => item.id !== pendingId)
                    : this.keyboardReorderSnapshot);
                this.readRevision++;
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
            this.discardResolvedRemoval();
        } catch {
            // Keep the visible items; the next settled sync attempt refreshes the status again.
        }
    }

    /** A refresh that reports the pending item as gone closes the window without a second delete. */
    private discardResolvedRemoval(): void {
        const removal = this.pendingRemoval();
        if (!removal || this.items().some((item) => item.id === removal.id)) return;
        this.clearRemovalTimer();
        this.hiddenItemIds.update((hidden) => {
            const next = new Set(hidden);
            next.delete(removal.id);
            return next;
        });
        this.pendingRemoval.set(null);
    }

    private contextKey(): string {
        const active = this.context.activeContext();
        return active.kind === 'household' ? `household:${active.id}` : 'personal';
    }

    private async loadItems(): Promise<void> {
        const contextKey = this.contextKey();
        const revision = ++this.readRevision;
        this.discardRemovalWindow();
        this.loading.set(true);
        this.items.set([]);
        try {
            const result = await this.toBuyService.getItems();
            const items = Array.isArray(result) ? result : result.items;
            if (revision !== this.readRevision || contextKey !== this.contextKey()) return;
            this.items.set(items);
            this.error.set(null);
        } catch (error) {
            if (revision !== this.readRevision || contextKey !== this.contextKey()) return;
            this.items.set([]);
            this.setError(error);
        } finally {
            if (revision === this.readRevision && contextKey === this.contextKey()) this.loading.set(false);
        }
    }

    /**
     * Re-reads Household items after a refresh pass without showing a loading state or
     * clearing visible content. Drafts, drawers, and an open removal window are kept.
     */
    private async reloadItemsAfterRefresh(): Promise<void> {
        const contextKey = this.contextKey();
        const revision = ++this.readRevision;
        try {
            const result = await this.toBuyService.getItems();
            if (revision !== this.readRevision || contextKey !== this.contextKey()) return;
            const items = Array.isArray(result) ? result : result.items;
            this.items.set(items);
            this.error.set(null);
            this.loading.set(false);
            this.discardResolvedRemoval();
        } catch {
            if (revision !== this.readRevision || contextKey !== this.contextKey()) return;
            // Keep the visible items; a pending first read must resolve its loading state.
            if (this.loading()) void this.loadItems();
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
