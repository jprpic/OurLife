import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HouseholdCreationService } from '../../services/household-creation.service';
import { CreateHouseholdComponent } from './create-household';

describe('CreateHouseholdComponent', () => {
    let start: ReturnType<typeof vi.fn>;
    let originalClipboard: PropertyDescriptor | undefined;

    beforeEach(async () => {
        window.history.replaceState({}, '', '/');
        originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
        start = vi.fn(async () => ({
            kind: 'created' as const,
            householdId: 'household-1',
            name: 'Family',
            invitationUrl: 'https://example.test/join?token=abc',
        }));

        await TestBed.configureTestingModule({
            imports: [CreateHouseholdComponent],
            providers: [{
                provide: HouseholdCreationService,
                useValue: {
                    start,
                    resumeAfterOAuth: vi.fn(),
                    acknowledgeCreated: vi.fn(),
                },
            }],
        }).compileComponents();
    });

    afterEach(() => {
        if (originalClipboard) {
            Object.defineProperty(navigator, 'clipboard', originalClipboard);
        } else {
            Reflect.deleteProperty(navigator, 'clipboard');
        }
    });

    it('announces when the invitation link is copied', async () => {
        const writeText = vi.fn(async (_text: string) => { });
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        });
        const fixture = TestBed.createComponent(CreateHouseholdComponent);
        fixture.detectChanges();

        const createButton = Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
        ).find((button) => button.textContent?.includes('Create Household'));
        createButton?.click();
        await fixture.whenStable();
        fixture.detectChanges();

        const copyButton = Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
        ).find((button) => button.textContent?.includes('Copy link'));
        copyButton?.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(writeText).toHaveBeenCalledWith('https://example.test/join?token=abc');
        expect(fixture.nativeElement.querySelector('[role="status"]')?.textContent)
            .toContain('Invitation link copied.');
    });

    it('explains that the link can be copied manually when clipboard access fails', async () => {
        const writeText = vi.fn(async (_text: string) => {
            throw new Error('Clipboard unavailable');
        });
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        });
        const fixture = TestBed.createComponent(CreateHouseholdComponent);
        fixture.detectChanges();

        const createButton = Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
        ).find((button) => button.textContent?.includes('Create Household'));
        createButton?.click();
        await fixture.whenStable();
        fixture.detectChanges();

        const copyButton = Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
        ).find((button) => button.textContent?.includes('Copy link'));
        copyButton?.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent)
            .toContain('select and copy it manually');
    });
});
