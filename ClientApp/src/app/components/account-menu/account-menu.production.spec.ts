import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';

import { AppUpdateService } from '../../services/app-update.service';
import { APP_VERSION_LOADER } from '../../services/app-version.service';
import { AuthService } from '../../services/auth.service';
import { HouseholdContextService } from '../../services/household-context.service';
import { AccountMenuComponent } from './account-menu.production';

describe('Production AccountMenuComponent', () => {
    const testUser: User = {
        id: 'user-id',
        app_metadata: {},
        user_metadata: {},
        aud: 'authenticated',
        created_at: '2026-12-04T00:00:00.000Z',
        email: 'test@example.com',
    };
    let authService: {
        initialized: ReturnType<typeof signal<boolean>>;
        user: ReturnType<typeof signal<User | null>>;
        signInWithGoogle: ReturnType<typeof vi.fn<() => Promise<void>>>;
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
        authService = {
            initialized: signal(true),
            user: signal<User | null>(null),
            signInWithGoogle: vi.fn(async () => undefined),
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

    it('opens the menu with Refresh data and Reload app actions', () => {
        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        host.querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        expect(host.querySelector('#app-menu-panel')?.getAttribute('aria-label')).toBe('Menu');
        const actions = [...host.querySelectorAll('.menu-row')].map((row) => row.textContent?.trim());
        expect(actions).toEqual(['Refresh data', 'Reload app']);
    });

    it('refreshes Household data without reloading and ignores repeat taps', async () => {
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
        refreshRow.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();
        refreshRow.dispatchEvent(new MouseEvent('click'));
        await Promise.resolve();
        fixture.detectChanges();

        expect(contextService.refreshData).toHaveBeenCalledOnce();
        expect(updateService.reloadApp).not.toHaveBeenCalled();
        expect(refreshRow.disabled).toBe(true);
        expect(refreshRow.textContent).toContain('Refreshing…');

        finishRefresh();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(refreshRow.disabled).toBe(false);
        expect(refreshRow.textContent).toContain('Refresh data');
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
        expect(host.querySelector('.menu-error[role="alert"]')?.textContent)
            .toContain('Could not connect to Household data.');
        expect(updateService.reloadApp).not.toHaveBeenCalled();
    });

    it('reloads the app without refreshing and ignores repeat taps', async () => {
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

    it('starts Google sign-in from the production menu', async () => {
        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();
        host.querySelector('.account-action')?.dispatchEvent(new MouseEvent('click'));
        await fixture.whenStable();

        expect(authService.signInWithGoogle).toHaveBeenCalledOnce();
    });

    it('signs out from the production menu and closes the panel', async () => {
        authService.user.set(testUser);
        authService.signOut.mockImplementation(async () => {
            authService.user.set(null);
        });

        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector('.menu-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        expect(host.textContent).toContain('test@example.com');
        host.querySelector('.account-action')?.dispatchEvent(new MouseEvent('click'));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(authService.signOut).toHaveBeenCalledOnce();
        expect(host.querySelector('#app-menu-panel')).toBeNull();
    });
});
