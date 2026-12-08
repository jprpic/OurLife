import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal, WritableSignal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ShoppingItem } from '../../models/shopping.model';
import { HouseholdContextService } from '../../services/household-context.service';
import { ToBuyService } from '../../services/to-buy.service';
import { ToBuyPageComponent } from './to-buy-page';

describe('ToBuyPageComponent', () => {
    let fixture: ComponentFixture<ToBuyPageComponent>;
    let syncVersion: WritableSignal<number>;
    let service: {
        getItems: ReturnType<typeof vi.fn>;
        addItem: ReturnType<typeof vi.fn>;
        toggleChecked: ReturnType<typeof vi.fn>;
        clearChecked: ReturnType<typeof vi.fn>;
        reorderItems: ReturnType<typeof vi.fn>;
        syncVersion: WritableSignal<number>;
    };

    const items: ShoppingItem[] = [
        { id: 'g-1', title: 'Apples', categoryId: 'groceries', checked: false, createdAt: '2026-01-03' },
        { id: 'g-2', title: 'Bread', categoryId: 'groceries', checked: false, createdAt: '2026-01-02' },
        { id: 'h-1', title: 'Soap', categoryId: 'hygiene', checked: false, createdAt: '2026-01-01' },
        { id: 'hw-1', title: 'Screws', categoryId: 'hardware', checked: false, createdAt: '2025-12-31' },
    ];

    beforeEach(async () => {
        syncVersion = signal(0);
        service = {
            getItems: vi.fn().mockResolvedValue({ source: 'personal', items }),
            addItem: vi.fn().mockImplementation(async (title: string, categoryId: string) => [
                { id: 'new-1', title, categoryId, checked: false, createdAt: '2026-12-04T12:00:00.000Z' },
                ...items,
            ]),
            toggleChecked: vi.fn().mockResolvedValue(items),
            clearChecked: vi.fn().mockResolvedValue(items),
            reorderItems: vi.fn().mockImplementation(async (categoryId: string, orderedIds: string[]) => {
                const byId = new Map(items.filter((item) => item.categoryId === categoryId).map((item) => [item.id, item]));
                const orderedCategoryItems = orderedIds.map((id) => byId.get(id)!);
                let nextCategoryIndex = 0;
                return items.map((item) => item.categoryId === categoryId
                    ? orderedCategoryItems[nextCategoryIndex++]
                    : item);
            }),
            syncVersion,
        };

        await TestBed.configureTestingModule({
            imports: [ToBuyPageComponent],
            providers: [
                { provide: ToBuyService, useValue: service },
                {
                    provide: HouseholdContextService,
                    useValue: {
                        activeContext: signal({ kind: 'personal' }),
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(ToBuyPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('should render the shopping category drawers', () => {
        const text = fixture.nativeElement.textContent as string;
        expect(text).toContain('Groceries');
        expect(text).toContain('Hygiene');
        expect(text).toContain('Hardware');
    });

    it('should include the household category in the global category picker', () => {
        const categoryPicker = fixture.nativeElement.querySelector('select') as HTMLSelectElement;
        const householdOption = Array.from(categoryPicker.options).find((option) => option.value === 'household');

        expect(householdOption?.textContent).toContain('Household');
    });

    it('adds through global entry and opens the selected category after confirmation', async () => {
        const input = fixture.nativeElement.querySelector('[aria-label="New shopping item"]') as HTMLInputElement;
        input.value = 'Bananas';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        fixture.detectChanges();

        await (fixture.componentInstance as unknown as { onGlobalAdd: () => Promise<void> }).onGlobalAdd();
        fixture.detectChanges();

        expect(service.addItem).toHaveBeenCalledWith('Bananas', 'groceries');
        expect(input.value).toBe('');
        expect(fixture.nativeElement.textContent).toContain('Bananas');
    });

    it('should not render per-category add controls', () => {
        const text = fixture.nativeElement.textContent as string;

        expect(text).not.toContain('+ Add');
        expect(text).not.toContain('Cancel');
        expect(text).not.toContain('Save');
    });

    it('prevents the browser context menu from opening on a reorder handle', () => {
        const handle = fixture.nativeElement.querySelector('[aria-label="Reorder Apples"]') as HTMLButtonElement;
        const contextMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });

        handle.dispatchEvent(contextMenu);

        expect(contextMenu.defaultPrevented).toBe(true);
    });

    it('tracks the insertion line and reorders before the hovered item', async () => {
        const secondHandle = fixture.nativeElement.querySelector('[aria-label="Reorder Bread"]') as HTMLButtonElement;
        const firstItemRow = fixture.nativeElement.querySelector('[data-item-id="g-1"]') as HTMLElement;
        setBounds(firstItemRow.parentElement as HTMLElement, { left: 0, top: 80, width: 400, height: 320 });
        setBounds(firstItemRow, { left: 0, top: 100, width: 400, height: 52 });

        const touchStart = createTouchEvent('touchstart', 1, 30, 50);
        secondHandle.dispatchEvent(touchStart);
        expect(touchStart.defaultPrevented).toBe(false);
        await new Promise((resolve) => setTimeout(resolve, 420));
        fixture.detectChanges();

        const draggedRow = fixture.nativeElement.querySelector('[data-item-id="g-2"]') as HTMLElement;
        expect(draggedRow.classList.contains('pointer-dragging')).toBe(true);
        expect(document.querySelector('.reorder-preview')?.textContent).toContain('Bread');

        const touchMove = createTouchEvent('touchmove', 1, 150, 110);
        secondHandle.dispatchEvent(touchMove);
        expect(touchMove.defaultPrevented).toBe(true);
        fixture.detectChanges();

        const preview = document.querySelector('.reorder-preview') as HTMLElement;
        expect(preview.style.left).toBe('150px');
        expect(preview.style.top).toBe('110px');
        expect(firstItemRow.classList.contains('drop-before')).toBe(true);

        secondHandle.dispatchEvent(createTouchEvent('touchend', 1, 150, 110));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.reorderItems).toHaveBeenCalledWith('groceries', ['g-2', 'g-1']);
        expect(Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.shopping-item'),
        ).map((item) => item.dataset['itemId']))
            .toEqual(['g-2', 'g-1']);
        expect(fixture.nativeElement.querySelector('[data-item-id="g-2"]')?.getAttribute('data-category-id'))
            .toBe('groceries');
    });

    it('keeps the before-target slot when moving an earlier item downward', async () => {
        const firstHandle = fixture.nativeElement.querySelector('[aria-label="Reorder Apples"]') as HTMLButtonElement;
        const secondItemRow = fixture.nativeElement.querySelector('[data-item-id="g-2"]') as HTMLElement;
        setBounds(secondItemRow.parentElement as HTMLElement, { left: 0, top: 80, width: 400, height: 320 });
        setBounds(secondItemRow, { left: 0, top: 100, width: 400, height: 52 });

        firstHandle.dispatchEvent(createPointerEvent('pointerdown', {
            button: 0,
            clientX: 30,
            clientY: 50,
            pointerId: 3,
            pointerType: 'mouse',
        }));
        fixture.detectChanges();

        firstHandle.dispatchEvent(createPointerEvent('pointermove', {
            clientX: 150,
            clientY: 110,
            pointerId: 3,
        }));
        fixture.detectChanges();
        expect(secondItemRow.classList.contains('drop-before')).toBe(true);

        firstHandle.dispatchEvent(createPointerEvent('pointerup', {
            clientX: 150,
            clientY: 110,
            pointerId: 3,
        }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.reorderItems).not.toHaveBeenCalled();
        expect(Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.shopping-item'),
        ).map((item) => item.dataset['itemId']))
            .toEqual(['g-1', 'g-2']);
    });

    it('shows and drops after the target when the pointer is below its midpoint', async () => {
        const firstHandle = fixture.nativeElement.querySelector('[aria-label="Reorder Apples"]') as HTMLButtonElement;
        const secondItemRow = fixture.nativeElement.querySelector('[data-item-id="g-2"]') as HTMLElement;
        setBounds(secondItemRow.parentElement as HTMLElement, { left: 0, top: 80, width: 400, height: 320 });
        setBounds(secondItemRow, { left: 0, top: 100, width: 400, height: 52 });

        firstHandle.dispatchEvent(createPointerEvent('pointerdown', {
            button: 0,
            clientX: 30,
            clientY: 50,
            pointerId: 4,
            pointerType: 'mouse',
        }));
        fixture.detectChanges();

        firstHandle.dispatchEvent(createPointerEvent('pointermove', {
            clientX: 150,
            clientY: 140,
            pointerId: 4,
        }));
        fixture.detectChanges();
        expect(secondItemRow.classList.contains('drop-after')).toBe(true);

        firstHandle.dispatchEvent(createPointerEvent('pointerup', {
            clientX: 150,
            clientY: 140,
            pointerId: 4,
        }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.reorderItems).toHaveBeenCalledWith('groceries', ['g-2', 'g-1']);
        expect(Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.shopping-item'),
        ).map((item) => item.dataset['itemId']))
            .toEqual(['g-2', 'g-1']);
    });

    it('cancels a touch hold when the finger moves before drag activation', async () => {
        const handle = fixture.nativeElement.querySelector('[aria-label="Reorder Bread"]') as HTMLButtonElement;
        handle.dispatchEvent(createTouchEvent('touchstart', 2, 10, 10));
        const touchMove = createTouchEvent('touchmove', 2, 20, 10);
        handle.dispatchEvent(touchMove);
        expect(touchMove.defaultPrevented).toBe(false);
        await new Promise((resolve) => setTimeout(resolve, 420));
        fixture.detectChanges();

        expect(service.reorderItems).not.toHaveBeenCalled();
        expect(fixture.nativeElement.querySelector('[data-item-id="g-2"]')?.classList.contains('pointer-dragging'))
            .toBe(false);
    });

    it('supports keyboard reordering and announces the new position', async () => {
        const handle = fixture.nativeElement.querySelector('[aria-label="Reorder Apples"]') as HTMLButtonElement;
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.reorderItems).toHaveBeenCalledWith('groceries', ['g-2', 'g-1']);
        expect(fixture.nativeElement.textContent).toContain('Apples moved to position 2 of 2');
    });

    async function applySyncState(nextItems: ShoppingItem[]): Promise<void> {
        service.getItems.mockResolvedValue({ source: 'local', items: nextItems });
        syncVersion.update((version) => version + 1);
        TestBed.tick();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    it('shows a calm item marker after a failed shopping item without a detail region', async () => {
        await applySyncState(items.map((item) => item.id === 'g-1'
            ? { ...item, syncStatus: 'failed' as const }
            : item));

        expect(fixture.nativeElement.querySelector('.sync-marker')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.sync-detail')).toBeNull();
        expect(fixture.nativeElement.textContent).toContain('Unsynced');
    });

    it('shows the item marker for pending work while confirmed offline', async () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

        await applySyncState(items.map((item) => item.id === 'g-1'
            ? { ...item, syncStatus: 'pending' as const }
            : item));

        expect(fixture.nativeElement.querySelector('.sync-marker')).not.toBeNull();
    });

    it('does not flash an item marker for pending work while online', async () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

        await applySyncState(items.map((item) => item.id === 'g-1'
            ? { ...item, syncStatus: 'pending' as const }
            : item));

        expect(fixture.nativeElement.querySelector('.sync-marker')).toBeNull();
    });

    it('clears the item marker once the outbox operation is acknowledged', async () => {
        await applySyncState(items.map((item) => item.id === 'g-1'
            ? { ...item, syncStatus: 'failed' as const }
            : item));
        expect(fixture.nativeElement.querySelector('.sync-marker')).not.toBeNull();

        await applySyncState(items.map((item) => ({ ...item, syncStatus: 'synced' as const })));

        expect(fixture.nativeElement.querySelector('.sync-marker')).toBeNull();
    });

    it('never shows sync feedback for Personal items', () => {
        expect(fixture.nativeElement.querySelector('.sync-marker')).toBeNull();
        expect(fixture.nativeElement.querySelector('.sync-detail')).toBeNull();
    });
});

function createPointerEvent(type: string, properties: Record<string, string | number>): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    for (const [property, value] of Object.entries(properties)) {
        Object.defineProperty(event, property, { value });
    }
    return event;
}

function createTouchEvent(type: string, identifier: number, clientX: number, clientY: number): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const touch = { identifier, clientX, clientY };
    Object.defineProperty(event, 'changedTouches', { value: [touch] });
    Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [touch] });
    return event;
}

function setBounds(element: HTMLElement, bounds: { left: number; top: number; width: number; height: number }): void {
    Object.defineProperty(element, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
            ...bounds,
            right: bounds.left + bounds.width,
            bottom: bounds.top + bounds.height,
        }),
    });
}
