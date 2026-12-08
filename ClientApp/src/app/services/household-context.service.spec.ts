import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { User } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import {
    HOUSEHOLD_CONTEXT_STORAGE_KEY,
    HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
    HouseholdContextService,
} from './household-context.service';
import { HouseholdSyncEngine } from './household-sync-engine';

function savedSelection(accountId: string, householdId: string, name: string): string {
    return JSON.stringify({ accountId, householdId, name });
}

describe('HouseholdContextService', () => {
    const testUser: User = {
        id: 'user-1',
        app_metadata: {},
        user_metadata: {},
        aud: 'authenticated',
        created_at: '2026-12-04T00:00:00.000Z',
    };

    let user: ReturnType<typeof signal<User | null>>;
    let initialized: ReturnType<typeof signal<boolean>>;
    let membershipResult: {
        data: unknown;
        error: { message: string } | null;
    };
    let eq: ReturnType<typeof vi.fn>;
    let authService: {
        initialized: typeof initialized;
        user: typeof user;
        client: {
            from: ReturnType<typeof vi.fn>;
        };
    };

    beforeEach(() => {
        localStorage.clear();
        user = signal<User | null>(null);
        initialized = signal(false);
        membershipResult = { data: [], error: null };
        eq = vi.fn(async () => membershipResult);
        authService = {
            initialized,
            user,
            client: {
                from: vi.fn(() => ({
                    select: vi.fn(() => ({
                        eq,
                    })),
                })),
            },
        };

        TestBed.configureTestingModule({
            providers: [
                HouseholdContextService,
                { provide: AuthService, useValue: authService },
            ],
        });
    });

    it('starts in Personal while authentication is unresolved and when signed out', () => {
        const service = TestBed.inject(HouseholdContextService);

        expect(service.activeContext()).toEqual({ kind: 'personal' });
        expect(service.memberships()).toEqual([]);

        initialized.set(true);
        TestBed.tick();
        expect(service.activeContext()).toEqual({ kind: 'personal' });
        expect(authService.client.from).not.toHaveBeenCalled();
    });

    it('restores a valid persisted Household and clears a stale membership', async () => {
        localStorage.setItem(HOUSEHOLD_CONTEXT_STORAGE_KEY, 'household-1');
        membershipResult = {
            data: [{ household_id: 'household-1', households: { id: 'household-1', name: 'Family' } }],
            error: null,
        };
        user.set(testUser);
        initialized.set(true);

        const service = TestBed.inject(HouseholdContextService);
        await service.refreshMemberships();

        expect(service.activeContext()).toEqual({
            kind: 'household',
            id: 'household-1',
            name: 'Family',
        });

        localStorage.setItem(HOUSEHOLD_CONTEXT_STORAGE_KEY, 'stale');
        membershipResult = { data: [], error: null };
        await service.refreshMemberships();

        expect(service.activeContext()).toEqual({ kind: 'personal' });
        expect(localStorage.getItem(HOUSEHOLD_CONTEXT_STORAGE_KEY)).toBeNull();
    });

    it('switches by persisting before activation and rejects unavailable or failed selections', async () => {
        membershipResult = {
            data: [{ household_id: 'household-1', households: { id: 'household-1', name: 'Family' } }],
            error: null,
        };
        user.set(testUser);
        initialized.set(true);

        const service = TestBed.inject(HouseholdContextService);
        await service.refreshMemberships();

        expect(await service.selectContext({ kind: 'household', id: 'household-1' })).toBe('selected');
        expect(service.activeContext()).toEqual({
            kind: 'household',
            id: 'household-1',
            name: 'Family',
        });

        expect(await service.selectContext({ kind: 'household', id: 'missing' })).toBe('unavailable');
        expect(service.activeContext().kind).toBe('household');

        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('blocked');
        });
        expect(await service.selectContext({ kind: 'household', id: 'household-1' })).toBe('persistence-failure');
        expect(service.activeContext().kind).toBe('household');
        vi.restoreAllMocks();

        expect(await service.selectContext({ kind: 'personal' })).toBe('selected');
        expect(service.activeContext()).toEqual({ kind: 'personal' });

        membershipResult = {
            data: [{ household_id: 'household-1', households: { id: 'household-1', name: 'Family' } }],
            error: null,
        };
        await service.refreshMemberships();
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
            throw new DOMException('blocked');
        });
        expect(await service.selectContext({ kind: 'personal' })).toBe('persistence-failure');
        vi.restoreAllMocks();
    });

    it('preserves the saved Household ID on fetch failure and exposes a retry', async () => {
        localStorage.setItem(HOUSEHOLD_CONTEXT_STORAGE_KEY, 'household-1');
        membershipResult = { data: null, error: { message: 'offline' } };
        user.set(testUser);
        initialized.set(true);

        const service = TestBed.inject(HouseholdContextService);
        await service.refreshMemberships();

        expect(service.activeContext()).toEqual({ kind: 'personal' });
        expect(service.error()).toBe('Could not load Household memberships.');
        expect(localStorage.getItem(HOUSEHOLD_CONTEXT_STORAGE_KEY)).toBe('household-1');

        membershipResult = {
            data: [{ household_id: 'household-1', households: { id: 'household-1', name: 'Family' } }],
            error: null,
        };
        await service.refreshMemberships();
        expect(service.activeContext().kind).toBe('household');

        membershipResult = { data: null, error: { message: 'offline' } };
        await service.refreshMemberships();
        expect(service.activeContext()).toEqual({
            kind: 'household',
            id: 'household-1',
            name: 'Family',
        });
        expect(service.selectionStatus()).toBe('unverified');
        expect(service.memberships()).toEqual([]);
        expect(localStorage.getItem(HOUSEHOLD_CONTEXT_STORAGE_KEY)).toBe('household-1');
    });

    it('reconciles renames and removed memberships without choosing stale context', () => {
        const service = TestBed.inject(HouseholdContextService);
        service.memberships.set([
            { id: 'household-1', name: 'Family' },
            { id: 'household-2', name: 'Office' },
        ]);
        service.activeContext.set({ kind: 'household', id: 'household-1', name: 'Family' });

        service.reconcileRenamedHousehold('household-1', 'Renamed');
        expect(service.memberships()).toEqual([
            { id: 'household-1', name: 'Renamed' },
            { id: 'household-2', name: 'Office' },
        ]);
        expect(service.activeContext()).toEqual({
            kind: 'household',
            id: 'household-1',
            name: 'Renamed',
        });

        service.reconcileRemovedMembership('household-1');
        expect(service.memberships()).toEqual([{ id: 'household-2', name: 'Office' }]);
        expect(service.activeContext()).toEqual({ kind: 'personal' });
        expect(localStorage.getItem(HOUSEHOLD_CONTEXT_STORAGE_KEY)).toBeNull();
    });

    it('falls back immediately to Personal on account change', async () => {
        membershipResult = {
            data: [{ household_id: 'household-1', households: { id: 'household-1', name: 'Family' } }],
            error: null,
        };
        localStorage.setItem(HOUSEHOLD_CONTEXT_STORAGE_KEY, 'household-1');
        user.set(testUser);
        initialized.set(true);
        const service = TestBed.inject(HouseholdContextService);
        await service.refreshMemberships();
        expect(service.activeContext().kind).toBe('household');

        const nextUser = { ...testUser, id: 'user-2' };
        user.set(nextUser);
        TestBed.tick();

        expect(service.activeContext()).toEqual({ kind: 'personal' });
        expect(service.memberships()).toEqual([]);
    });

    it('does not expose a stale membership error after sign-out', async () => {
        let resolveOld: ((value: {
            data: unknown;
            error: { message: string } | null;
        }) => void) | undefined;
        eq.mockImplementationOnce(() => new Promise((resolve) => {
            resolveOld = resolve;
        }));

        user.set(testUser);
        initialized.set(true);
        const service = TestBed.inject(HouseholdContextService);
        const oldRequest = service.refreshMemberships();

        user.set(null);
        resolveOld?.({ data: null, error: { message: 'fetch failed' } });
        await oldRequest;

        expect(service.activeContext()).toEqual({ kind: 'personal' });
        expect(service.memberships()).toEqual([]);
        expect(service.error()).toBeNull();
    });

    describe('restoring cached Household context', () => {
        it('restores the saved Household before membership verification resolves', () => {
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-9', 'Cached family'),
            );
            localStorage.setItem(HOUSEHOLD_CONTEXT_STORAGE_KEY, 'outdated-legacy-id');
            eq.mockImplementation(() => new Promise(() => undefined));
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();

            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-9',
                name: 'Cached family',
            });
            expect(service.selectionStatus()).toBe('unverified');
            expect(service.memberships()).toEqual([]);
            expect(service.error()).toBeNull();
            expect(localStorage.getItem(HOUSEHOLD_CONTEXT_STORAGE_KEY)).toBe('household-9');
        });

        it('never restores a selection saved by another account', async () => {
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-2', 'household-9', 'Other account'),
            );
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();

            expect(service.activeContext()).toEqual({ kind: 'personal' });

            await service.refreshMemberships();
            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(service.selectionStatus()).toBe('verified');
        });

        it('keeps a restored Household after verification and persists the refreshed name', async () => {
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Old name'),
            );
            membershipResult = {
                data: [{ household_id: 'household-1', households: { id: 'household-1', name: 'Family' } }],
                error: null,
            };
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            expect(service.selectionStatus()).toBe('unverified');

            await service.refreshMemberships();

            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
            expect(service.selectionStatus()).toBe('verified');
            expect(service.memberships()).toEqual([{ id: 'household-1', name: 'Family' }]);
            expect(service.error()).toBeNull();
            expect(localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY))
                .toBe(savedSelection('user-1', 'household-1', 'Family'));
        });

        it('switches to Personal and clears both keys when the Household is absent from memberships', async () => {
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-9', 'Gone'),
            );
            localStorage.setItem(HOUSEHOLD_CONTEXT_STORAGE_KEY, 'household-9');
            membershipResult = { data: [], error: null };
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            expect(service.activeContext().kind).toBe('household');

            await service.refreshMemberships();

            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(service.selectionStatus()).toBe('verified');
            expect(service.error()).toBeNull();
            expect(localStorage.getItem(HOUSEHOLD_CONTEXT_STORAGE_KEY)).toBeNull();
            expect(localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY)).toBeNull();
        });

        it('retains the restored Household and processes sync when verification fails offline', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = { data: null, error: { message: 'offline' } };
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await service.refreshMemberships();

            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
            expect(service.selectionStatus()).toBe('unverified');
            expect(service.memberships()).toEqual([]);
            expect(service.error()).toBe('Could not verify Household membership. Showing saved data only.');
            expect(localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY)).not.toBeNull();
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
        });

        it('falls back to Personal without synchronization on a non-network verification failure', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = { data: null, error: { message: 'unauthorized' } };
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await service.refreshMemberships();

            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(service.selectionStatus()).toBe('verified');
            expect(service.error()).toBe('Could not load Household memberships.');
            expect(localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY)).not.toBeNull();
            expect(processHousehold).not.toHaveBeenCalled();
        });

        it('drops the restored context when signing out during verification', async () => {
            let resolveOld: ((value: {
                data: unknown;
                error: { message: string } | null;
            }) => void) | undefined;
            eq.mockImplementationOnce(() => new Promise((resolve) => {
                resolveOld = resolve;
            }));
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            expect(service.activeContext().kind).toBe('household');

            user.set(null);
            TestBed.tick();
            expect(service.activeContext()).toEqual({ kind: 'personal' });

            resolveOld?.({ data: null, error: { message: 'offline' } });
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(service.memberships()).toEqual([]);
            expect(service.error()).toBeNull();
        });

        it('shows Personal without a Household flash when nothing was saved', () => {
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();

            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(service.selectionStatus()).toBe('verified');
        });
    });
});
