import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';

import { environment } from '../../../environments/environment';
import { AppUpdateService } from '../../services/app-update.service';
import { APP_VERSION_LOADER } from '../../services/app-version.service';
import { AuthService } from '../../services/auth.service';
import { HouseholdContextService } from '../../services/household-context.service';
import { AccountMenuComponent } from './account-menu';

describe('AccountMenuComponent', () => {
    const testUser: User = {
        id: 'user-id',
        app_metadata: {},
        user_metadata: {},
        aud: 'authenticated',
        created_at: '2026-12-04T00:00:00.000Z',
        email: 'test@example.com',
    };
    const otherUser: User = { ...testUser, id: 'other-user-id', email: 'invitee@ourlife.test' };
    let authService: {
        initialized: ReturnType<typeof signal<boolean>>;
        user: ReturnType<typeof signal<User | null>>;
        signInWithGoogle: ReturnType<typeof vi.fn<() => Promise<void>>>;
        signInWithPassword: ReturnType<typeof vi.fn<(email: string, password: string) => Promise<void>>>;
        signOut: ReturnType<typeof vi.fn<() => Promise<void>>>;
    };
    let updateService: {
        reloadApp: ReturnType<typeof vi.fn<() => Promise<void>>>;
    };
    let contextService: {
        refreshData: ReturnType<typeof vi.fn<() => Promise<void>>>;
        error: ReturnType<typeof signal<string | null>>;
    };

    beforeEach(async () => {
        Object.assign(environment, { localPasswordSignIn: false });
        authService = {
            initialized: signal(true),
            user: signal<User | null>(null),
            signInWithGoogle: vi.fn(async () => undefined),
            signInWithPassword: vi.fn(async () => undefined),
            signOut: vi.fn(async () => undefined),
        };
        updateService = {
            reloadApp: vi.fn(async () => undefined),
        };
        contextService = {
            refreshData: vi.fn(async () => undefined),
            error: signal<string | null>(null),
        };

        await TestBed.configureTestingModule({
            imports: [AccountMenuComponent],
            providers: [
                { provide: AuthService, useValue: authService },
                { provide: AppUpdateService, useValue: updateService },
                { provide: APP_VERSION_LOADER, useValue: vi.fn(async () => null) },
                { provide: HouseholdContextService, useValue: contextService },
            ],
        }).compileComponents();
    });

    it('explains that Google sign-in is only for shared households', () => {
        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        (fixture.nativeElement as HTMLElement).querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        expect((fixture.nativeElement as HTMLElement).textContent).toContain('Personal lists work without an account');
    });

    it('starts Google sign-in from the account menu', async () => {
        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        (fixture.nativeElement as HTMLElement).querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();
        (fixture.nativeElement as HTMLElement).querySelector('.account-action')?.dispatchEvent(new MouseEvent('click'));
        await fixture.whenStable();

        expect(authService.signInWithGoogle).toHaveBeenCalledOnce();
    });

    it('offers password sign-in only when local password sign-in is enabled', () => {
        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        (fixture.nativeElement as HTMLElement).querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        expect((fixture.nativeElement as HTMLElement).querySelector('input[type="password"]')).toBeNull();
        expect((fixture.nativeElement as HTMLElement).textContent).toContain('Continue with Google');

        Object.assign(environment, { localPasswordSignIn: true });
        const localFixture = TestBed.createComponent(AccountMenuComponent);
        localFixture.detectChanges();
        (localFixture.nativeElement as HTMLElement).querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        localFixture.detectChanges();

        const localMenu = localFixture.nativeElement as HTMLElement;
        expect(localMenu.querySelector('input[type="email"]')).not.toBeNull();
        expect(localMenu.querySelector('input[type="password"]')).not.toBeNull();
        expect(localMenu.textContent).not.toContain('Create account');
        expect(localMenu.textContent).not.toContain('Continue with Google');
    });

    it('trims the email and disables submission while password sign-in is pending', async () => {
        Object.assign(environment, { localPasswordSignIn: true });
        let resolveSignIn!: () => void;
        authService.signInWithPassword.mockReturnValue(new Promise<void>((resolve) => {
            resolveSignIn = resolve;
        }));

        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();
        const email = host.querySelector<HTMLInputElement>('input[type="email"]')!;
        const password = host.querySelector<HTMLInputElement>('input[type="password"]')!;
        email.value = '  member@ourlife.test  ';
        email.dispatchEvent(new Event('input'));
        password.value = 'LocalMember123!';
        password.dispatchEvent(new Event('input'));
        await fixture.whenStable();
        fixture.detectChanges();
        host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        fixture.detectChanges();

        expect(authService.signInWithPassword).toHaveBeenCalledWith('member@ourlife.test', 'LocalMember123!');
        expect(host.querySelector<HTMLButtonElement>('form button')?.disabled).toBe(true);
        expect(host.textContent).toContain('Signing in…');

        authService.user.set(testUser);
        resolveSignIn();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.textContent).toContain('test@example.com');
        expect(host.querySelector('form')).toBeNull();
    });

    it('shows password sign-in errors and keeps the form retryable', async () => {
        Object.assign(environment, { localPasswordSignIn: true });
        authService.signInWithPassword.mockRejectedValue(new Error('Invalid login credentials'));

        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();
        const email = host.querySelector<HTMLInputElement>('input[type="email"]')!;
        const password = host.querySelector<HTMLInputElement>('input[type="password"]')!;
        email.value = 'member@ourlife.test';
        email.dispatchEvent(new Event('input'));
        password.value = 'wrong-password';
        password.dispatchEvent(new Event('input'));
        await fixture.whenStable();
        fixture.detectChanges();
        host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('[role="alert"]')?.textContent).toContain('Invalid login credentials');
        expect(host.querySelector('form')).not.toBeNull();
        expect(host.querySelector<HTMLButtonElement>('form button')?.disabled).toBe(false);
        expect(host.textContent).not.toContain('Signed in as');
    });

    it('rejects invalid email before requesting password sign-in', async () => {
        Object.assign(environment, { localPasswordSignIn: true });

        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();
        const email = host.querySelector<HTMLInputElement>('input[type="email"]')!;
        const password = host.querySelector<HTMLInputElement>('input[type="password"]')!;
        email.value = 'not-an-email';
        email.dispatchEvent(new Event('input'));
        password.value = 'password';
        password.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(authService.signInWithPassword).not.toHaveBeenCalled();
        expect(host.querySelector('[role="alert"]')?.textContent).toContain('valid email');
    });

    it('shows the signed-in user and supports signing out', async () => {
        authService.user.set(testUser);
        authService.signOut.mockRejectedValue(new Error('Could not sign out'));
        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        (fixture.nativeElement as HTMLElement).querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        expect((fixture.nativeElement as HTMLElement).textContent).toContain('test@example.com');
        (fixture.nativeElement as HTMLElement).querySelector('.account-action')?.dispatchEvent(new MouseEvent('click'));
        await fixture.whenStable();

        expect(authService.signOut).toHaveBeenCalledOnce();
        expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain('Could not sign out');
        expect((fixture.nativeElement as HTMLElement).textContent).toContain('test@example.com');
    });

    it('returns to signed-out state and follows the next signed-in account', async () => {
        Object.assign(environment, { localPasswordSignIn: true });
        authService.user.set(testUser);
        authService.signOut.mockImplementation(async () => {
            authService.user.set(null);
        });
        authService.signInWithPassword.mockImplementation(async () => {
            authService.user.set(otherUser);
        });

        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const trigger = host.querySelector('.menu-trigger')!;
        trigger.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();
        host.querySelector('.account-action')?.dispatchEvent(new MouseEvent('click'));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('#app-menu-panel')).toBeNull();
        trigger.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();
        const email = host.querySelector<HTMLInputElement>('input[type="email"]')!;
        const password = host.querySelector<HTMLInputElement>('input[type="password"]')!;
        email.value = 'invitee@ourlife.test';
        password.value = 'LocalInvitee123!';
        host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(authService.signInWithPassword).toHaveBeenCalledWith('invitee@ourlife.test', 'LocalInvitee123!');
        expect(host.textContent).toContain('invitee@ourlife.test');
        expect(host.querySelector('form')).toBeNull();
    });

    it('opens the app menu with Refresh data and Reload app actions', () => {
        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const trigger = host.querySelector('.menu-trigger')!;

        expect(trigger.getAttribute('aria-label')).toBe('Menu');

        trigger.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        expect(host.querySelector('#app-menu-panel')?.getAttribute('aria-label')).toBe('Menu');
        const actions = [...host.querySelectorAll('.menu-row')].map((row) => row.textContent?.trim());
        expect(actions).toEqual(['Refresh data', 'Reload app']);
    });

    it('refreshes Household data from the menu without reloading and ignores repeat taps', async () => {
        let finishRefresh!: () => void;
        contextService.refreshData.mockReturnValue(new Promise<void>((resolve) => {
            finishRefresh = resolve;
        }));

        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        const refreshRow = host.querySelector<HTMLButtonElement>('[data-menu-action="refresh"]')!;
        const reloadRow = host.querySelector<HTMLButtonElement>('[data-menu-action="reload"]')!;
        refreshRow.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();
        refreshRow.dispatchEvent(new MouseEvent('click'));
        await Promise.resolve();
        fixture.detectChanges();

        expect(contextService.refreshData).toHaveBeenCalledOnce();
        expect(updateService.reloadApp).not.toHaveBeenCalled();
        expect(refreshRow.disabled).toBe(true);
        expect(refreshRow.textContent).toContain('Refreshing…');
        expect(reloadRow.disabled).toBe(false);

        finishRefresh();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(refreshRow.disabled).toBe(false);
        expect(refreshRow.textContent).toContain('Refresh data');
        expect(host.querySelector('.menu-error')).toBeNull();
    });

    it('re-enables refresh and shows the connection message when refreshing fails', async () => {
        contextService.refreshData.mockRejectedValue(new Error('offline'));

        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        const refreshRow = host.querySelector<HTMLButtonElement>('[data-menu-action="refresh"]')!;
        refreshRow.dispatchEvent(new MouseEvent('click'));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(refreshRow.disabled).toBe(false);
        expect(refreshRow.textContent).toContain('Refresh data');
        expect(host.querySelector('.menu-error[role="alert"]')?.textContent)
            .toContain('Could not connect to Household data.');
        expect(updateService.reloadApp).not.toHaveBeenCalled();
    });

    it('shows the context connection message reported after a refresh', async () => {
        contextService.refreshData.mockImplementation(async () => {
            contextService.error.set('Could not verify Household membership. Showing saved data only.');
        });

        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        host.querySelector('[data-menu-action="refresh"]')?.dispatchEvent(new MouseEvent('click'));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('.menu-error[role="alert"]')?.textContent)
            .toContain('Could not verify Household membership. Showing saved data only.');
        expect(updateService.reloadApp).not.toHaveBeenCalled();
    });

    it('reloads the app from the menu without refreshing and ignores repeat taps', async () => {
        let finishReload!: () => void;
        updateService.reloadApp.mockReturnValue(new Promise<void>((resolve) => {
            finishReload = resolve;
        }));

        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        const reloadRow = host.querySelector<HTMLButtonElement>('[data-menu-action="reload"]')!;
        reloadRow.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();
        reloadRow.dispatchEvent(new MouseEvent('click'));
        await Promise.resolve();
        fixture.detectChanges();

        expect(updateService.reloadApp).toHaveBeenCalledOnce();
        expect(contextService.refreshData).not.toHaveBeenCalled();
        expect(reloadRow.disabled).toBe(true);
        expect(reloadRow.textContent).toContain('Reloading…');

        finishReload();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(reloadRow.disabled).toBe(false);
        expect(reloadRow.textContent).toContain('Reload app');
    });
});
