import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../services/auth.service';
import { HouseholdCreationService } from '../../services/household-creation.service';
import { CreateHouseholdComponent } from './create-household';

describe('CreateHouseholdComponent', () => {
    let start: ReturnType<typeof vi.fn>;
    let resumeAfterOAuth: ReturnType<typeof vi.fn>;
    let signInWithPassword: ReturnType<typeof vi.fn>;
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
        resumeAfterOAuth = vi.fn();
        signInWithPassword = vi.fn(async () => undefined);

        await TestBed.configureTestingModule({
            imports: [CreateHouseholdComponent],
            providers: [
                {
                    provide: HouseholdCreationService,
                    useValue: {
                        start,
                        resumeAfterOAuth,
                        acknowledgeCreated: vi.fn(),
                    },
                },
                { provide: AuthService, useValue: { signInWithPassword } },
            ],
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

    it('collects a local sign-in and finishes creation after it succeeds', async () => {
        start.mockResolvedValue({ kind: 'sign-in-required' as const });
        resumeAfterOAuth.mockResolvedValue({
            kind: 'created' as const,
            householdId: 'household-1',
            name: 'Family',
            invitationUrl: 'https://example.test/join?token=abc',
        });
        const fixture = TestBed.createComponent(CreateHouseholdComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        buttonByText(host, 'Create Household')?.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(start).toHaveBeenCalledOnce();
        expect(host.querySelector('app-local-sign-in')).not.toBeNull();
        expect(host.textContent).toContain('Sign in and create');
        expect(buttonByText(host, 'Create Household')).toBeUndefined();

        host.querySelector<HTMLInputElement>('input[type="email"]')!.value = 'member@ourlife.test';
        host.querySelector<HTMLInputElement>('input[type="password"]')!.value = 'LocalMember123!';
        host.querySelector('app-local-sign-in form')?.dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
        );
        await fixture.whenStable();
        fixture.detectChanges();

        expect(signInWithPassword).toHaveBeenCalledWith('member@ourlife.test', 'LocalMember123!');
        expect(resumeAfterOAuth).toHaveBeenCalledOnce();
        expect(host.textContent).toContain('Family is ready');
    });
});

function buttonByText(host: HTMLElement, text: string): HTMLButtonElement | undefined {
    return Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent?.includes(text));
}
