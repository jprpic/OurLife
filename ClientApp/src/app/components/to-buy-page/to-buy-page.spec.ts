import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ShoppingItem } from '../../models/shopping.model';
import { ToBuyService } from '../../services/to-buy.service';
import { ToBuyPageComponent } from './to-buy-page';

describe('ToBuyPageComponent', () => {
    let fixture: ComponentFixture<ToBuyPageComponent>;
    let service: {
        getItems: ReturnType<typeof vi.fn>;
        toggleChecked: ReturnType<typeof vi.fn>;
        clearChecked: ReturnType<typeof vi.fn>;
        reorderItems: ReturnType<typeof vi.fn>;
    };

    const items: ShoppingItem[] = [
        { id: 'g-1', title: 'Apples', categoryId: 'groceries', checked: false, createdAt: '2026-01-03' },
        { id: 'g-2', title: 'Bread', categoryId: 'groceries', checked: false, createdAt: '2026-01-02' },
        { id: 'h-1', title: 'Soap', categoryId: 'hygiene', checked: false, createdAt: '2026-01-01' },
        { id: 'hw-1', title: 'Screws', categoryId: 'hardware', checked: false, createdAt: '2025-12-31' },
    ];

    beforeEach(async () => {
        service = {
            getItems: vi.fn().mockResolvedValue(items),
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
        };

        await TestBed.configureTestingModule({
            imports: [ToBuyPageComponent],
            providers: [{ provide: ToBuyService, useValue: service }],
        }).compileComponents();

        fixture = TestBed.createComponent(ToBuyPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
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

    it('should not render per-category add controls', () => {
        const text = fixture.nativeElement.textContent as string;

        expect(text).not.toContain('+ Add');
        expect(text).not.toContain('Cancel');
        expect(text).not.toContain('Save');
    });

    it('reorders items with touch pointer events without changing their category', async () => {
        const secondHandle = fixture.nativeElement.querySelector('[aria-label="Reorder Bread"]') as HTMLButtonElement;
        const firstItemRow = fixture.nativeElement.querySelector('[data-item-id="g-1"]') as HTMLElement;
        const previousElementFromPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
        Object.defineProperty(document, 'elementFromPoint', {
            configurable: true,
            value: () => firstItemRow,
        });

        try {
            const pointerDown = new Event('pointerdown', { bubbles: true, cancelable: true });
            Object.defineProperties(pointerDown, {
                button: { value: 0 },
                pointerId: { value: 1 },
                pointerType: { value: 'touch' },
            });
            secondHandle.dispatchEvent(pointerDown);

            const pointerUp = new Event('pointerup', { bubbles: true, cancelable: true });
            Object.defineProperties(pointerUp, {
                clientX: { value: 10 },
                clientY: { value: 10 },
                pointerId: { value: 1 },
            });
            secondHandle.dispatchEvent(pointerUp);
            await fixture.whenStable();
            fixture.detectChanges();
        } finally {
            if (previousElementFromPoint) {
                Object.defineProperty(document, 'elementFromPoint', previousElementFromPoint);
            } else {
                Reflect.deleteProperty(document, 'elementFromPoint');
            }
        }

        expect(service.reorderItems).toHaveBeenCalledWith('groceries', ['g-2', 'g-1']);
        expect(Array.from(fixture.nativeElement.querySelectorAll('.shopping-item'))
            .map((item: Element) => (item as HTMLElement).dataset['itemId']))
            .toEqual(['g-2', 'g-1']);
        expect(fixture.nativeElement.querySelector('[data-item-id="g-2"]')?.getAttribute('data-category-id'))
            .toBe('groceries');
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
});
