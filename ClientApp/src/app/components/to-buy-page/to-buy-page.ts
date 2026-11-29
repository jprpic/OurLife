import { Component, computed, inject, signal } from '@angular/core';

import { ShoppingCategoryId, shoppingCategories, ShoppingItem } from '../../models/shopping.model';
import { ToBuyService } from '../../services/to-buy.service';

@Component({
    selector: 'app-to-buy-page',
    standalone: true,
    templateUrl: './to-buy-page.html',
    styleUrl: './to-buy-page.css',
})
export class ToBuyPageComponent {
    private readonly toBuyService = inject(ToBuyService);
    protected readonly shoppingCategories = shoppingCategories;
    protected readonly items = signal<ShoppingItem[]>([]);
    protected readonly draft = signal('');
    protected readonly categoryDraft = signal<ShoppingCategoryId>('groceries');
    protected readonly openDrawers = signal<Record<string, boolean>>({ groceries: true });
    protected readonly pointerDraggedItemId = signal<string | null>(null);
    protected readonly keyboardPickedUpItemId = signal<string | null>(null);
    protected readonly reorderAnnouncement = signal('');
    private activePointerId: number | null = null;
    private keyboardReorderSnapshot: ShoppingItem[] | null = null;

    protected readonly visibleCategories = computed(() =>
        shoppingCategories.filter((category) =>
            this.items().some((item) => item.categoryId === category.id),
        ),
    );

    constructor() {
        void this.loadItems();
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

    protected onGlobalAdd(): void {
        const value = this.draft().trim();
        if (!value) return;

        void this.toBuyService.addItem(value, this.categoryDraft()).then((items) => {
            this.items.set(items);
            this.draft.set('');
            this.openDrawers.update((current) => ({ ...current, [this.categoryDraft()]: true }));
        });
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
        this.items.set(await this.toBuyService.toggleChecked(id));
    }

    protected async clearChecked(): Promise<void> {
        this.items.set(await this.toBuyService.clearChecked());
    }

    protected startPointerReorder(event: PointerEvent, id: string): void {
        if (event.pointerType === 'mouse' && event.button !== 0) return;

        event.preventDefault();
        this.pointerDraggedItemId.set(id);
        this.activePointerId = event.pointerId;
        (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    }

    protected async finishPointerReorder(event: PointerEvent, categoryId: ShoppingCategoryId): Promise<void> {
        if (event.pointerId !== this.activePointerId) return;

        const draggedId = this.pointerDraggedItemId();
        const targetRow = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.shopping-item');
        const targetId = targetRow?.dataset['itemId'];
        const targetCategoryId = targetRow?.dataset['categoryId'];
        this.endPointerReorder();

        if (draggedId && targetId && targetCategoryId === categoryId && draggedId !== targetId) {
            await this.moveItem(draggedId, targetId, categoryId);
        }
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

    protected endPointerReorder(event?: PointerEvent): void {
        if (event && event.pointerId !== this.activePointerId) return;
        this.pointerDraggedItemId.set(null);
        this.activePointerId = null;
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
        const from = categoryItems.findIndex((item) => item.id === id);
        const to = Math.max(0, Math.min(categoryItems.length - 1, from + offset));
        if (from < 0 || from === to) return;

        const [item] = categoryItems.splice(from, 1);
        categoryItems.splice(to, 0, item);
        this.applyCategoryOrder(categoryId, categoryItems);
        this.reorderAnnouncement.set(`${item.title} moved to position ${to + 1} of ${categoryItems.length}`);
    }

    private async dropKeyboardReorder(id: string, categoryId: ShoppingCategoryId): Promise<void> {
        const item = this.itemsForCategory(categoryId).find((candidate) => candidate.id === id);
        this.keyboardPickedUpItemId.set(null);
        this.keyboardReorderSnapshot = null;
        await this.persistItemOrder(categoryId);
        if (item) {
            const position = this.itemsForCategory(categoryId).findIndex((candidate) => candidate.id === id) + 1;
            this.reorderAnnouncement.set(`${item.title} moved to position ${position} of ${this.itemsForCategory(categoryId).length}`);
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

    private async moveItem(draggedId: string, targetId: string, categoryId: ShoppingCategoryId): Promise<void> {
        const categoryItems = this.itemsForCategory(categoryId);
        const from = categoryItems.findIndex((item) => item.id === draggedId);
        const to = categoryItems.findIndex((item) => item.id === targetId);
        if (from < 0 || to < 0) return;

        const [item] = categoryItems.splice(from, 1);
        categoryItems.splice(to, 0, item);
        this.applyCategoryOrder(categoryId, categoryItems);
        await this.persistItemOrder(categoryId);
        this.reorderAnnouncement.set(`${item.title} moved to position ${to + 1} of ${categoryItems.length}`);
    }

    private applyCategoryOrder(categoryId: ShoppingCategoryId, orderedItems: ShoppingItem[]): void {
        let nextCategoryIndex = 0;
        this.items.update((items) => items.map((item) => item.categoryId === categoryId
            ? orderedItems[nextCategoryIndex++]
            : item));
    }

    private async persistItemOrder(categoryId: ShoppingCategoryId): Promise<void> {
        const reordered = await this.toBuyService.reorderItems(
            categoryId,
            this.itemsForCategory(categoryId).map((item) => item.id),
        );
        this.items.set(reordered);
    }

    private async loadItems(): Promise<void> {
        this.items.set(await this.toBuyService.getItems());
    }
}
