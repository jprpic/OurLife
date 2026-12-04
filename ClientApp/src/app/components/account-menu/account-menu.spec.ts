import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';

import { AuthService } from '../../services/auth.service';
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
    let authService: {
        initialized: ReturnType<typeof signal<boolean>>;
        user: ReturnType<typeof signal<User | null>>;
        signInWithGoogle: ReturnType<typeof vi.fn<() => Promise<void>>>;
        signOut: ReturnType<typeof vi.fn<() => Promise<void>>>;
    };

    beforeEach(async () => {
        authService = {
            initialized: signal(true),
            user: signal<User | null>(null),
            signInWithGoogle: vi.fn(async () => undefined),
            signOut: vi.fn(async () => undefined),
        };

        await TestBed.configureTestingModule({
            imports: [AccountMenuComponent],
            providers: [{ provide: AuthService, useValue: authService }],
        }).compileComponents();
    });

    it('explains that Google sign-in is only for shared households', () => {
        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        (fixture.nativeElement as HTMLElement).querySelector('.profile-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        expect((fixture.nativeElement as HTMLElement).textContent).toContain('Personal lists work without an account');
    });

    it('starts Google sign-in from the account menu', async () => {
        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        (fixture.nativeElement as HTMLElement).querySelector('.profile-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();
        (fixture.nativeElement as HTMLElement).querySelector('.account-action')?.dispatchEvent(new MouseEvent('click'));
        await fixture.whenStable();

        expect(authService.signInWithGoogle).toHaveBeenCalledOnce();
    });

    it('shows the signed-in user and supports signing out', async () => {
        authService.user.set(testUser);
        const fixture = TestBed.createComponent(AccountMenuComponent);
        fixture.detectChanges();
        (fixture.nativeElement as HTMLElement).querySelector('.profile-trigger')?.dispatchEvent(new MouseEvent('click'));
        fixture.detectChanges();

        expect((fixture.nativeElement as HTMLElement).textContent).toContain('test@example.com');
        (fixture.nativeElement as HTMLElement).querySelector('.account-action')?.dispatchEvent(new MouseEvent('click'));
        await fixture.whenStable();

        expect(authService.signOut).toHaveBeenCalledOnce();
    });
});
