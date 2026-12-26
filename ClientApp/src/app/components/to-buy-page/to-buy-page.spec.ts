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
    let refreshVersion: WritableSignal<number>;
    let activeContext: WritableSignal<{ kind: 'personal' } | { kind: 'household'; id: string; name: string }>;
    let currentItems: ShoppingItem[];
    let service: {
        getItems: ReturnType<typeof vi.fn>;
        addItem: ReturnType<typeof vi.fn>;
        toggleChecked: ReturnType<typeof vi.fn>;
        clearChecked: ReturnType<typeof vi.fn>;
        deleteItem: ReturnType<typeof vi.fn>;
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
        refreshVersion = signal(0);
        activeContext = signal<{ kind: 'personal' } | { kind: 'household'; id: string; name: string }>({
            kind: 'personal',
        });
        currentItems = items.map((item) => ({ ...item }));
        service = {
            getItems: vi.fn().mockImplementation(async () => ({ source: 'personal', items: currentItems })),
            addItem: vi.fn().mockImplementation(async (title: string, categoryId: string) => {
                const item: ShoppingItem = {
                    id: 'new-1',
                    title,
                    categoryId: categoryId as ShoppingItem['categoryId'],
                    checked: false,
                    createdAt: '2026-12-04T12:00:00.000Z',
                };
                currentItems = [item, ...currentItems];
                return currentItems;
            }),
            toggleChecked: vi.fn().mockImplementation(async (id: string) => {
                currentItems = currentItems.map((item) => item.id === id
                    ? { ...item, checked: !item.checked }
                    : item);
                return currentItems;
            }),
            clearChecked: vi.fn().mockImplementation(async () => {
                currentItems = currentItems.filter((item) => !item.checked);
                return currentItems;
            }),
            deleteItem: vi.fn().mockImplementation(async (id: string) => {
                currentItems = currentItems.filter((item) => item.id !== id);
                return currentItems;
            }),
            reorderItems: vi.fn().mockImplementation(async (categoryId: string, orderedIds: string[]) => {
                const byId = new Map(currentItems
                    .filter((item) => item.categoryId === categoryId)
                    .map((item) => [item.id, item]));
                const orderedCategoryItems = orderedIds.map((id) => byId.get(id)!);
                let nextCategoryIndex = 0;
                currentItems = currentItems.map((item) => item.categoryId === categoryId
                    ? orderedCategoryItems[nextCategoryIndex++]
                    : item);
                return currentItems;
            }),
            syncVersion,
        };

        await TestBed.configureTestingModule({
            imports: [ToBuyPageComponent],
            providers: [
                { provide: ToBuyService, useValue: service },
                {
                    provide: HouseholdContextService,
                    useValue: { activeContext, refreshVersion },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(ToBuyPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    });

    afterEach(() => {
        vi.useRealTimers();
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

    async function applyRefresh(nextItems: ShoppingItem[]): Promise<void> {
        service.getItems.mockResolvedValue({ source: 'local', items: nextItems });
        refreshVersion.update((version) => version + 1);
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

    function row(itemId: string): HTMLElement | null {
        return fixture.nativeElement.querySelector(`[data-item-id="${itemId}"]`);
    }

    function rowIds(): string[] {
        return Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.shopping-item'),
        ).map((item) => item.dataset['itemId']!);
    }

    function swipe(itemId: string, deltaX: number, deltaY = 0, origin?: Element): void {
        const rowElement = row(itemId)!;
        const target = origin ?? (rowElement.querySelector('.item-title') as HTMLElement);
        target.dispatchEvent(createPointerEvent('pointerdown', {
            pointerId: 9,
            pointerType: 'touch',
            clientX: 200,
            clientY: 100,
        }));
        target.dispatchEvent(createPointerEvent('pointermove', {
            pointerId: 9,
            clientX: 200 + deltaX,
            clientY: 100 + deltaY,
        }));
        target.dispatchEvent(createPointerEvent('pointerup', {
            pointerId: 9,
            clientX: 200 + deltaX,
            clientY: 100 + deltaY,
        }));
    }

    async function openRemovalWindow(itemId: string): Promise<void> {
        const item = currentItems.find((candidate) => candidate.id === itemId)!;
        await (fixture.componentInstance as unknown as {
            requestRemoval: (item: ShoppingItem) => Promise<void>;
        }).requestRemoval(item);
        fixture.detectChanges();
    }

    it('hides a row swiped past the commit distance and opens the undo window without deleting', async () => {
        swipe('g-1', -120);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(row('g-1')).toBeNull();
        expect((fixture.nativeElement.querySelector('.drawer .drawer-count') as HTMLElement).textContent?.trim())
            .toBe('1');
        expect(fixture.nativeElement.querySelector('.undo-bar')?.textContent).toContain('Apples removed');
        expect(service.deleteItem).not.toHaveBeenCalled();
    });

    it('undo restores the row in place without any service call', async () => {
        swipe('g-1', -120);
        await fixture.whenStable();
        fixture.detectChanges();

        (fixture.nativeElement.querySelector('.undo-button') as HTMLButtonElement).click();
        fixture.detectChanges();

        expect(row('g-1')).not.toBeNull();
        expect(rowIds()).toEqual(['g-1', 'g-2']);
        expect(fixture.nativeElement.querySelector('.undo-bar')).toBeNull();
        expect(service.deleteItem).not.toHaveBeenCalled();
        expect(fixture.nativeElement.textContent).toContain('Restored Apples');
    });

    it('applies exactly one removal when the undo window elapses', async () => {
        vi.useFakeTimers();
        await openRemovalWindow('g-1');

        await vi.advanceTimersByTimeAsync(3000);
        fixture.detectChanges();

        expect(service.deleteItem).toHaveBeenCalledTimes(1);
        expect(service.deleteItem).toHaveBeenCalledWith('g-1');
        expect(row('g-1')).toBeNull();
        expect(fixture.nativeElement.querySelector('.undo-bar')).toBeNull();
    });

    it('snaps the row back when the swipe is under the commit distance', async () => {
        swipe('g-1', -40);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(row('g-1')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.undo-bar')).toBeNull();
        expect(service.deleteItem).not.toHaveBeenCalled();
        expect((row('g-1') as HTMLElement).style.transform).toBe('');
    });

    it('opens the same undo window from the per-row Remove control', async () => {
        const remove = fixture.nativeElement.querySelector('[aria-label="Remove Apples"]') as HTMLButtonElement;
        expect(remove).not.toBeNull();

        remove.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(row('g-1')).toBeNull();
        expect(fixture.nativeElement.querySelector('.undo-bar')?.textContent).toContain('Apples removed');
        expect(service.deleteItem).not.toHaveBeenCalled();
    });

    it('commits the previous removal before opening a second window', async () => {
        (fixture.nativeElement.querySelector('[aria-label="Remove Apples"]') as HTMLButtonElement).click();
        await fixture.whenStable();
        fixture.detectChanges();

        (fixture.nativeElement.querySelector('[aria-label="Remove Bread"]') as HTMLButtonElement).click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.deleteItem).toHaveBeenCalledTimes(1);
        expect(service.deleteItem).toHaveBeenCalledWith('g-1');
        expect(row('g-2')).toBeNull();
        expect(fixture.nativeElement.querySelector('.undo-bar')?.textContent).toContain('Bread removed');
    });

    it('commits a pending removal before persisting a drag reorder', async () => {
        const calls: string[] = [];
        service.deleteItem.mockImplementation(async (id: string) => {
            calls.push(`delete:${id}`);
            currentItems = currentItems.filter((item) => item.id !== id);
            return currentItems;
        });
        service.reorderItems.mockImplementation(async (categoryId: string, orderedIds: string[]) => {
            calls.push('reorder');
            const byId = new Map(currentItems
                .filter((item) => item.categoryId === categoryId)
                .map((item) => [item.id, item]));
            const orderedCategoryItems = orderedIds.map((id) => byId.get(id)!);
            let nextCategoryIndex = 0;
            currentItems = currentItems.map((item) => item.categoryId === categoryId
                ? orderedCategoryItems[nextCategoryIndex++]
                : item);
            return currentItems;
        });

        await openRemovalWindow('hw-1');

        const secondItemRow = row('g-2')!;
        setBounds(secondItemRow.parentElement as HTMLElement, { left: 0, top: 80, width: 400, height: 320 });
        setBounds(secondItemRow, { left: 0, top: 100, width: 400, height: 52 });
        const handle = fixture.nativeElement.querySelector('[aria-label="Reorder Apples"]') as HTMLButtonElement;

        handle.dispatchEvent(createPointerEvent('pointerdown', {
            button: 0,
            clientX: 30,
            clientY: 50,
            pointerId: 3,
            pointerType: 'mouse',
        }));
        fixture.detectChanges();
        handle.dispatchEvent(createPointerEvent('pointermove', { clientX: 150, clientY: 140, pointerId: 3 }));
        fixture.detectChanges();
        handle.dispatchEvent(createPointerEvent('pointerup', { clientX: 150, clientY: 140, pointerId: 3 }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(calls).toEqual(['delete:hw-1', 'reorder']);
        expect(service.reorderItems).toHaveBeenCalledWith('groceries', ['g-2', 'g-1']);
    });

    it('commits a pending removal before clearing checked items', async () => {
        const calls: string[] = [];
        service.deleteItem.mockImplementation(async (id: string) => {
            calls.push(`delete:${id}`);
            currentItems = currentItems.filter((item) => item.id !== id);
            return currentItems;
        });
        service.clearChecked.mockImplementation(async () => {
            calls.push('clear');
            currentItems = currentItems.filter((item) => !item.checked);
            return currentItems;
        });

        await openRemovalWindow('hw-1');
        await (fixture.componentInstance as unknown as { clearChecked: () => Promise<void> }).clearChecked();

        expect(calls).toEqual(['delete:hw-1', 'clear']);
    });

    it('leaves a failed removal visible and reports the existing error', async () => {
        service.deleteItem.mockRejectedValue(new Error('offline'));
        await openRemovalWindow('g-1');

        await (fixture.componentInstance as unknown as {
            commitRemovalIfOpen: () => Promise<boolean>;
        }).commitRemovalIfOpen();
        fixture.detectChanges();

        expect(row('g-1')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.undo-bar')).toBeNull();
        expect(fixture.nativeElement.textContent).toContain('Could not connect to Household data.');
    });

    it('discards the pending removal when the active context changes', async () => {
        await openRemovalWindow('g-1');
        expect(row('g-1')).toBeNull();

        activeContext.set({ kind: 'household', id: 'hh-1', name: 'Home' });
        TestBed.tick();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(service.deleteItem).not.toHaveBeenCalled();
        expect(fixture.nativeElement.querySelector('.undo-bar')).toBeNull();
        expect(row('g-1')).not.toBeNull();
    });

    it('ignores vertical scrolls, rightward drags, and touches on the reorder handle', async () => {
        swipe('g-1', -4, -80);
        await fixture.whenStable();
        fixture.detectChanges();
        expect(row('g-1')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.undo-bar')).toBeNull();

        swipe('g-1', 120);
        await fixture.whenStable();
        fixture.detectChanges();
        expect(row('g-1')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.undo-bar')).toBeNull();

        const handle = fixture.nativeElement.querySelector('[aria-label="Reorder Apples"]') as HTMLButtonElement;
        swipe('g-1', -120, 0, handle);
        await fixture.whenStable();
        fixture.detectChanges();
        expect(row('g-1')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.undo-bar')).toBeNull();
        expect(service.deleteItem).not.toHaveBeenCalled();
    });

    it('renders new, renamed, checked, and deleted Household items after a refresh', async () => {
        activeContext.set({ kind: 'household', id: 'household-1', name: 'Family' });
        TestBed.tick();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(rowIds()).toEqual(['g-1', 'g-2']);

        let resolveRefresh!: (value: { source: string; items: ShoppingItem[] }) => void;
        service.getItems.mockReturnValueOnce(new Promise((resolve) => {
            resolveRefresh = resolve;
        }));
        refreshVersion.update((version) => version + 1);
        TestBed.tick();
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.shopping-loading')).toBeNull();
        expect(rowIds()).toEqual(['g-1', 'g-2']);

        resolveRefresh({
            source: 'local',
            items: [
                { id: 'g-new', title: 'New item', categoryId: 'groceries', checked: false, createdAt: '2026-01-04' },
                { id: 'g-1', title: 'Green apples', categoryId: 'groceries', checked: true, createdAt: '2026-01-03' },
                { id: 'g-2', title: 'Bread', categoryId: 'groceries', checked: false, createdAt: '2026-01-02' },
                { id: 'hw-1', title: 'Screws', categoryId: 'hardware', checked: false, createdAt: '2025-12-31' },
            ],
        });
        await fixture.whenStable();
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.shopping-error')).toBeNull();
        expect(fixture.nativeElement.querySelector('.shopping-loading')).toBeNull();
        expect(rowIds()).toEqual(['g-new', 'g-1', 'g-2']);
        expect(row('g-new')?.textContent).toContain('New item');
        expect(row('g-1')?.textContent).toContain('Green apples');
        expect(row('g-1')?.textContent).not.toContain('Apples');
        expect((row('g-1')?.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
        expect(row('h-1')).toBeNull();
        const drawerLabels = Array.from(
            fixture.nativeElement.querySelectorAll('.drawer-label') as NodeListOf<HTMLElement>,
        ).map((label) => label.textContent ?? '');
        expect(drawerLabels.some((label) => label.includes('Hygiene'))).toBe(false);
    });

    it('leaves the visible list, order, drawers, and draft untouched when a refresh brings no changes', async () => {
        const input = fixture.nativeElement.querySelector('[aria-label="New shopping item"]') as HTMLInputElement;
        input.value = 'Later item';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        fixture.detectChanges();
        const hardwareHeader = Array.from(
            fixture.nativeElement.querySelectorAll('.drawer-header') as NodeListOf<HTMLButtonElement>,
        ).find((header) => header.textContent?.includes('Hardware'))!;
        hardwareHeader.click();
        fixture.detectChanges();
        expect(row('hw-1')).not.toBeNull();

        await applyRefresh(currentItems.map((item) => ({ ...item })));

        expect(service.getItems).toHaveBeenCalledTimes(2);
        expect(fixture.nativeElement.querySelector('.shopping-error')).toBeNull();
        expect(fixture.nativeElement.querySelector('.shopping-loading')).toBeNull();
        expect(rowIds()).toEqual(['g-1', 'g-2', 'hw-1']);
        expect(input.value).toBe('Later item');
        expect(row('hw-1')).not.toBeNull();
    });

    it('preserves the add-bar draft, open drawers, and the removal window with undo through a refresh', async () => {
        const input = fixture.nativeElement.querySelector('[aria-label="New shopping item"]') as HTMLInputElement;
        input.value = 'Later item';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        fixture.detectChanges();
        const hardwareHeader = Array.from(
            fixture.nativeElement.querySelectorAll('.drawer-header') as NodeListOf<HTMLButtonElement>,
        ).find((header) => header.textContent?.includes('Hardware'))!;
        hardwareHeader.click();
        fixture.detectChanges();
        await openRemovalWindow('g-1');
        expect(row('g-1')).toBeNull();
        expect(fixture.nativeElement.querySelector('.undo-bar')?.textContent).toContain('Apples removed');

        await applyRefresh(currentItems.map((item) => ({ ...item })));

        expect(fixture.nativeElement.querySelector('.shopping-loading')).toBeNull();
        expect(input.value).toBe('Later item');
        expect(row('hw-1')).not.toBeNull();
        expect(row('g-1')).toBeNull();
        expect(fixture.nativeElement.querySelector('.undo-bar')?.textContent).toContain('Apples removed');

        (fixture.nativeElement.querySelector('.undo-button') as HTMLButtonElement).click();
        fixture.detectChanges();

        expect(row('g-1')?.textContent).toContain('Apples');
        expect(fixture.nativeElement.querySelector('.undo-bar')).toBeNull();
        expect(service.deleteItem).not.toHaveBeenCalled();
    });

    it('keeps the visible items and draft when a refresh fails', async () => {
        const input = fixture.nativeElement.querySelector('[aria-label="New shopping item"]') as HTMLInputElement;
        input.value = 'Unsaved item';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        fixture.detectChanges();

        service.getItems.mockRejectedValue(new Error('offline'));
        refreshVersion.update((version) => version + 1);
        TestBed.tick();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.shopping-error')).toBeNull();
        expect(fixture.nativeElement.querySelector('.shopping-loading')).toBeNull();
        expect(rowIds()).toEqual(['g-1', 'g-2']);
        expect(input.value).toBe('Unsaved item');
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
