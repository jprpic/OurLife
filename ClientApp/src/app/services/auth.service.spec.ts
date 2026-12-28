import { computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { User } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type AuthEventCallback = (event: string, session: { user: unknown } | null) => void;

const supabase = vi.hoisted(() => {
    let authCallback: AuthEventCallback | null = null;
    const unsubscribe = vi.fn();
    const onAuthStateChange = vi.fn((callback: AuthEventCallback) => {
        authCallback = callback;
        return { data: { subscription: { unsubscribe } } };
    });
    const createClient = vi.fn(() => ({
        auth: {
            onAuthStateChange,
            getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
            signInWithOAuth: vi.fn(async () => ({ error: null })),
            signInWithPassword: vi.fn(async () => ({ error: null })),
            signOut: vi.fn(async () => ({ error: null })),
        },
    }));
    return {
        createClient,
        onAuthStateChange,
        unsubscribe,
        emit: (event: string, session: { user: unknown } | null): void => {
            if (!authCallback) throw new Error('Auth state callback was not registered');
            authCallback(event, session);
        },
    };
});

vi.mock('@supabase/supabase-js', () => ({ createClient: supabase.createClient }));

import { AuthService } from './auth.service';

describe('AuthService', () => {
    const testUser: User = {
        id: 'user-1',
        app_metadata: {},
        user_metadata: {},
        aud: 'authenticated',
        created_at: '2026-12-04T00:00:00.000Z',
    };

    function createTrackedUser(service: AuthService): {
        accountId: ReturnType<typeof computed<string | null>>;
        seen: Array<string | null>;
    } {
        const seen: Array<string | null> = [];
        const accountId = computed(() => {
            const id = service.user()?.id ?? null;
            seen.push(id);
            return id;
        });
        return { accountId, seen };
    }

    beforeEach(() => {
        supabase.createClient.mockClear();
        supabase.onAuthStateChange.mockClear();
        supabase.unsubscribe.mockClear();
        TestBed.configureTestingModule({ providers: [AuthService] });
    });

    it('reports the signed-in user and marks auth initialized from the session event', () => {
        const service = TestBed.inject(AuthService);

        supabase.emit('INITIAL_SESSION', { user: testUser });

        expect(service.user()).toBe(testUser);
        expect(service.initialized()).toBe(true);
    });

    it('does not emit user for a token refresh of the same account', () => {
        const service = TestBed.inject(AuthService);
        supabase.emit('INITIAL_SESSION', { user: testUser });
        const { accountId, seen } = createTrackedUser(service);
        expect(accountId()).toBe('user-1');

        supabase.emit('TOKEN_REFRESHED', { user: { ...testUser, user_metadata: { refreshed: true } } });

        expect(accountId()).toBe('user-1');
        expect(seen).toEqual(['user-1']);
        expect(service.initialized()).toBe(true);
    });

    it('does not emit user for a user metadata update of the same account', () => {
        const service = TestBed.inject(AuthService);
        supabase.emit('INITIAL_SESSION', { user: testUser });
        const { accountId, seen } = createTrackedUser(service);
        expect(accountId()).toBe('user-1');

        supabase.emit('USER_UPDATED', { user: { ...testUser, email: 'updated@ourlife.test' } });

        expect(accountId()).toBe('user-1');
        expect(seen).toEqual(['user-1']);
    });

    it('emits user transitions across sign-out and sign-in for a different account', () => {
        const service = TestBed.inject(AuthService);
        supabase.emit('INITIAL_SESSION', { user: testUser });
        const { accountId, seen } = createTrackedUser(service);
        expect(accountId()).toBe('user-1');

        supabase.emit('SIGNED_OUT', null);
        expect(accountId()).toBeNull();

        supabase.emit('SIGNED_IN', { user: { ...testUser, id: 'user-2' } });
        expect(accountId()).toBe('user-2');
        expect(seen).toEqual(['user-1', null, 'user-2']);
    });

    it('emits null and the user again when the same account signs out and back in', () => {
        const service = TestBed.inject(AuthService);
        supabase.emit('INITIAL_SESSION', { user: testUser });
        const { accountId, seen } = createTrackedUser(service);
        expect(accountId()).toBe('user-1');

        supabase.emit('SIGNED_OUT', null);
        expect(accountId()).toBeNull();

        supabase.emit('SIGNED_IN', { user: { ...testUser } });
        expect(accountId()).toBe('user-1');
        expect(seen).toEqual(['user-1', null, 'user-1']);
    });
});
