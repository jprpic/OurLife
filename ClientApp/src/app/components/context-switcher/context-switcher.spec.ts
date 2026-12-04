import { NgZone, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    ActiveContext,
    HouseholdContextService,
    HouseholdMembership,
} from '../../services/household-context.service';
import { ContextSwitcherComponent } from './context-switcher';

describe('ContextSwitcherComponent', () => {
    let contextService: {
        activeContext: ReturnType<typeof signal>;
        memberships: ReturnType<typeof signal>;
        loading: ReturnType<typeof signal<boolean>>;
        error: ReturnType<typeof signal<string | null>>;
        refreshMemberships: ReturnType<typeof vi.fn>;
        selectContext: ReturnType<typeof vi.fn>;
    };

    beforeEach(async () => {
        contextService = {
            activeContext: signal<ActiveContext>({ kind: 'personal' }),
            memberships: signal<HouseholdMembership[]>([]),
            loading: signal(false),
            error: signal(null),
            refreshMemberships: vi.fn(async () => undefined),
            selectContext: vi.fn(async () => 'selected'),
        };

        await TestBed.configureTestingModule({
            imports: [ContextSwitcherComponent],
            providers: [{ provide: HouseholdContextService, useValue: contextService }],
        }).compileComponents();
    });

    it('shows the active Personal label and offers Personal in an accessible sheet', () => {
        const fixture = TestBed.createComponent(ContextSwitcherComponent);
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;

        expect(element.textContent).toContain('Personal');
        element.querySelector<HTMLButtonElement>('button')?.click();
        fixture.detectChanges();

        const dialog = element.querySelector('[role="dialog"]');
        expect(dialog?.getAttribute('aria-labelledby')).toBe('context-sheet-title');
        expect(element.querySelector('#context-sheet-title')?.textContent).toContain('Choose a context');
        expect(element.textContent).toContain('Personal');
    });

    it('dismisses the sheet with Escape and restores trigger focus', async () => {
        const fixture = TestBed.createComponent(ContextSwitcherComponent);
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        const trigger = element.querySelector<HTMLButtonElement>('button');

        trigger?.click();
        fixture.detectChanges();
        await fixture.whenStable();
        TestBed.inject(NgZone).run(() => {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        });
        await fixture.whenStable();
        fixture.detectChanges();

        expect(element.querySelector('[role="dialog"]')).toBeNull();
        expect(document.activeElement).toBe(trigger);
    });

    it('renders available memberships and applies a selected Household', async () => {
        contextService.memberships.set([
            { id: 'household-1', name: 'Family' },
        ]);
        const fixture = TestBed.createComponent(ContextSwitcherComponent);
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;

        element.querySelector<HTMLButtonElement>('button')?.click();
        fixture.detectChanges();
        const buttons = Array.from(element.querySelectorAll<HTMLButtonElement>('button'));
        const family = buttons.find((button) => button.textContent?.includes('Family'));

        family?.click();
        await fixture.whenStable();

        expect(contextService.selectContext).toHaveBeenCalledWith({
            kind: 'household',
            id: 'household-1',
        });
    });
});
