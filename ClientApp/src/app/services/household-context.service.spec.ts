import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import {
    HOUSEHOLD_CONTEXT_STORAGE_KEY,
    HOUSEHOLD_REFRESH_TIMEOUT_MS,
    HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
    HOUSEHOLD_STARTUP_TIMEOUT_MS,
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
    let restoreSession: ReturnType<typeof vi.fn>;
    let authService: {
        initialized: typeof initialized;
        user: typeof user;
        restoreSession: ReturnType<typeof vi.fn>;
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
        restoreSession = vi.fn(async () => undefined);
        authService = {
            initialized,
            user,
            restoreSession,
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
        localStorage.setItem(
            HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
            savedSelection('user-1', 'household-1', 'Family'),
        );
        user.set(testUser);
        const service = TestBed.inject(HouseholdContextService);
        service.memberships.set([
            { id: 'household-1', name: 'Family' },
            { id: 'household-2', name: 'Office' },
        ]);
        service.activeContext.set({ kind: 'household', id: 'household-1', name: 'Family' });
        const originalActive = service.activeContext();

        service.reconcileRenamedHousehold('household-1', 'Renamed');
        expect(service.memberships()).toEqual([
            { id: 'household-1', name: 'Renamed' },
            { id: 'household-2', name: 'Office' },
        ]);
        expect(service.activeContext()).toBe(originalActive);
        expect(service.activeContextLabel()).toBe('Renamed');
        expect(localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY))
            .toBe(savedSelection('user-1', 'household-1', 'Renamed'));

        service.reconcileRenamedHousehold('household-2', 'Office renamed');
        expect(service.memberships()).toEqual([
            { id: 'household-1', name: 'Renamed' },
            { id: 'household-2', name: 'Office renamed' },
        ]);
        expect(service.activeContext()).toBe(originalActive);
        expect(service.activeContextLabel()).toBe('Renamed');

        service.reconcileRemovedMembership('household-1');
        expect(service.memberships()).toEqual([{ id: 'household-2', name: 'Office renamed' }]);
        expect(service.activeContext()).toEqual({ kind: 'personal' });
        expect(service.activeContextLabel()).toBe('Personal');
        expect(localStorage.getItem(HOUSEHOLD_CONTEXT_STORAGE_KEY)).toBeNull();
    });

    it('emits a new active context when switching to a different Household', async () => {
        membershipResult = {
            data: [
                { household_id: 'household-1', households: { id: 'household-1', name: 'Family' } },
                { household_id: 'household-2', households: { id: 'household-2', name: 'Office' } },
            ],
            error: null,
        };
        user.set(testUser);
        initialized.set(true);
        const service = TestBed.inject(HouseholdContextService);
        await service.refreshMemberships();

        await expect(service.selectContext({ kind: 'household', id: 'household-1' }))
            .resolves.toBe('selected');
        const first = service.activeContext();
        expect(service.activeContextLabel()).toBe('Family');

        await expect(service.selectContext({ kind: 'household', id: 'household-2' }))
            .resolves.toBe('selected');
        expect(service.activeContext()).not.toBe(first);
        expect(service.activeContext()).toEqual({
            kind: 'household',
            id: 'household-2',
            name: 'Office',
        });
        expect(service.activeContextLabel()).toBe('Office');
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
            const restored = service.activeContext();

            await service.refreshMemberships();

            expect(service.activeContext()).toBe(restored);
            expect(service.activeContextLabel()).toBe('Family');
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

        it('keeps the saved Household unverified on a non-network verification failure', async () => {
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

        it.each([
            ['a WebKit load failure while navigator reports online', 'TypeError: Load failed', true],
            ['an HTTP 5xx server error', 'Internal server error', false],
            ['an expired access token error', 'JWT expired', false],
        ])('keeps the saved Household unverified for %s', async (_label, message, online) => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = { data: null, error: { message } };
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
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
            onLine.mockRestore();
        });

        it('keeps the saved Household unverified when the verification query throws', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            eq.mockImplementation(() => Promise.reject(new Error('unexpected transport failure')));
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
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
        });

        it('falls back to Personal when verification fails with no saved selection', async () => {
            membershipResult = { data: null, error: { message: 'TypeError: Load failed' } };
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await service.refreshMemberships();

            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(service.selectionStatus()).toBe('verified');
            expect(service.memberships()).toEqual([]);
            expect(service.error()).toBe('Could not load Household memberships.');
        });

        it('never restores a selection saved by another account on verification failure', async () => {
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-2', 'household-9', 'Other account'),
            );
            membershipResult = { data: null, error: { message: 'offline' } };
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await service.refreshMemberships();

            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(service.selectionStatus()).toBe('verified');
            expect(service.memberships()).toEqual([]);
            expect(service.error()).toBe('Could not load Household memberships.');
            expect(localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY))
                .toBe(savedSelection('user-2', 'household-9', 'Other account'));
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

    describe('synchronizing all verified Household contexts', () => {
        function threeMemberships(): { data: unknown; error: null } {
            return {
                data: [
                    { household_id: 'household-1', households: { id: 'household-1', name: 'One' } },
                    { household_id: 'household-2', households: { id: 'household-2', name: 'Two' } },
                    { household_id: 'household-3', households: { id: 'household-3', name: 'Three' } },
                ],
                error: null,
            };
        }

        it('processes every verified membership after startup verification', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            membershipResult = threeMemberships();
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();

            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(3));
            expect(processHousehold).toHaveBeenCalledWith({ accountId: 'user-1', householdId: 'household-1' });
            expect(processHousehold).toHaveBeenCalledWith({ accountId: 'user-1', householdId: 'household-2' });
            expect(processHousehold).toHaveBeenCalledWith({ accountId: 'user-1', householdId: 'household-3' });
            expect(service.memberships()).toHaveLength(3);
        });

        it('processes the active Household to completion before starting inactive ones', async () => {
            const resolvers = new Map<string, () => void>();
            const processHousehold = vi.fn((scope: { householdId: string }) => new Promise<void>((resolve) => {
                resolvers.set(scope.householdId, resolve);
            }));
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-2', 'Two'),
            );
            membershipResult = threeMemberships();
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();

            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(1));
            expect(processHousehold).toHaveBeenCalledWith({ accountId: 'user-1', householdId: 'household-2' });

            resolvers.get('household-2')!();
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(3));
        });

        it('starts inactive Households independently so a pending or failed context blocks none', async () => {
            let releasePending: (() => void) | undefined;
            const processHousehold = vi.fn((scope: { householdId: string }) => {
                if (scope.householdId === 'household-2') {
                    return new Promise<void>((resolve) => { releasePending = resolve; });
                }
                if (scope.householdId === 'household-3') {
                    return Promise.reject(new Error('offline'));
                }
                return Promise.resolve();
            });
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'One'),
            );
            membershipResult = threeMemberships();
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();

            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(3));
            expect(service.error()).toBeNull();
            releasePending!();
        });

        it('re-runs synchronization for every membership on a manual refresh', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            membershipResult = {
                data: [
                    { household_id: 'household-1', households: { id: 'household-1', name: 'One' } },
                    { household_id: 'household-2', households: { id: 'household-2', name: 'Two' } },
                ],
                error: null,
            };
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(2));

            await service.refreshMemberships();

            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(4));
        });

        it('contains a rejecting active Household and still synchronizes the rest without surfacing the failure', async () => {
            const processHousehold = vi.fn(async (_scope: { accountId: string; householdId: string }) => {
                throw new Error('sync failed');
            });
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-2', 'Two'),
            );
            membershipResult = threeMemberships();
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();

            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(3));
            expect(processHousehold.mock.calls[0][0]).toEqual({
                accountId: 'user-1',
                householdId: 'household-2',
            });
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-2',
                name: 'Two',
            });
            expect(service.error()).toBeNull();
        });

        it('performs no synchronization when signing out during verification', async () => {
            let resolveOld: ((value: {
                data: unknown;
                error: { message: string } | null;
            }) => void) | undefined;
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            eq.mockImplementationOnce(() => new Promise((resolve) => {
                resolveOld = resolve;
            }));
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();

            user.set(null);
            resolveOld?.(threeMemberships());
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(processHousehold).not.toHaveBeenCalled();
            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(service.memberships()).toEqual([]);
        });

        it('synchronizes verified memberships but never a stale saved Household absent from them', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-9', 'Gone'),
            );
            membershipResult = {
                data: [
                    { household_id: 'household-1', households: { id: 'household-1', name: 'One' } },
                    { household_id: 'household-2', households: { id: 'household-2', name: 'Two' } },
                ],
                error: null,
            };
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();

            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(2));
            expect(processHousehold).not.toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-9',
            });
            expect(processHousehold).toHaveBeenCalledWith({ accountId: 'user-1', householdId: 'household-1' });
            expect(processHousehold).toHaveBeenCalledWith({ accountId: 'user-1', householdId: 'household-2' });
            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY)).toBeNull();
        });
    });

    describe('synchronizing the activated Household', () => {
        async function arrangeWithMembership(
            processHousehold: ReturnType<typeof vi.fn>,
        ): Promise<HouseholdContextService> {
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            membershipResult = {
                data: [{ household_id: 'household-1', households: { id: 'household-1', name: 'Family' } }],
                error: null,
            };
            user.set(testUser);
            initialized.set(true);

            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await service.refreshMemberships();
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            }));
            await service.selectContext({ kind: 'personal' });
            processHousehold.mockClear();
            return service;
        }

        it('schedules processing for a selected Household without awaiting it', async () => {
            const processHousehold = vi.fn(
                (_scope: { accountId: string; householdId: string }) => new Promise<void>(() => undefined),
            );
            const service = await arrangeWithMembership(processHousehold);

            await expect(service.selectContext({ kind: 'household', id: 'household-1' }))
                .resolves.toBe('selected');

            expect(processHousehold).toHaveBeenCalledTimes(1);
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
        });

        it('schedules nothing when the selection is unavailable', async () => {
            const processHousehold = vi.fn(async () => undefined);
            const service = await arrangeWithMembership(processHousehold);

            await expect(service.selectContext({ kind: 'household', id: 'missing' }))
                .resolves.toBe('unavailable');

            expect(processHousehold).not.toHaveBeenCalled();
        });

        it('schedules nothing when selection persistence fails', async () => {
            const processHousehold = vi.fn(async () => undefined);
            const service = await arrangeWithMembership(processHousehold);

            vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
                throw new DOMException('blocked');
            });
            await expect(service.selectContext({ kind: 'household', id: 'household-1' }))
                .resolves.toBe('persistence-failure');
            await expect(service.registerAndActivateMembership({ id: 'household-2', name: 'Joined' }))
                .resolves.toBe('persistence-failure');
            vi.restoreAllMocks();

            expect(processHousehold).not.toHaveBeenCalled();
        });

        it('schedules processing for a joined Household only', async () => {
            const processHousehold = vi.fn(async () => undefined);
            const service = await arrangeWithMembership(processHousehold);

            await expect(service.registerAndActivateMembership({ id: 'household-2', name: 'Joined' }))
                .resolves.toBe('activated');

            expect(processHousehold).toHaveBeenCalledTimes(1);
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-2',
            });
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-2',
                name: 'Joined',
            });
            expect(service.memberships().map((membership) => membership.id))
                .toEqual(['household-1', 'household-2']);
        });

        it('schedules processing once for a newly created Household', async () => {
            const processHousehold = vi.fn(async () => undefined);
            const service = await arrangeWithMembership(processHousehold);

            await expect(service.registerAndActivateMembership({ id: 'household-3', name: 'New' }))
                .resolves.toBe('activated');

            expect(processHousehold).toHaveBeenCalledTimes(1);
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-3',
            });
        });

        it('schedules nothing when selecting Personal', async () => {
            const processHousehold = vi.fn(async () => undefined);
            const service = await arrangeWithMembership(processHousehold);

            await expect(service.selectContext({ kind: 'personal' })).resolves.toBe('selected');

            expect(processHousehold).not.toHaveBeenCalled();
        });

        it('swallows an offline activation failure and keeps the activated context', async () => {
            const processHousehold = vi.fn(async () => {
                throw new Error('offline');
            });
            const service = await arrangeWithMembership(processHousehold);

            await expect(service.selectContext({ kind: 'household', id: 'household-1' }))
                .resolves.toBe('selected');
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(processHousehold).toHaveBeenCalledTimes(1);
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
            expect(service.error()).toBeNull();
        });
    });

    describe('context readiness', () => {
        it('is not ready until authentication resolves', () => {
            const service = TestBed.inject(HouseholdContextService);

            expect(service.ready()).toBe(false);

            initialized.set(true);
            TestBed.tick();

            expect(service.ready()).toBe(true);
            expect(service.activeContext()).toEqual({ kind: 'personal' });
        });

        it('restores the saved Household immediately but waits for verification before becoming ready', async () => {
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-9', 'Cached family'),
            );
            let resolveVerification!: (value: { data: unknown; error: null }) => void;
            eq.mockImplementationOnce(() => new Promise((resolve) => {
                resolveVerification = resolve;
            }));
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);

            expect(service.ready()).toBe(false);

            TestBed.tick();

            expect(service.ready()).toBe(false);
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-9',
                name: 'Cached family',
            });

            resolveVerification({
                data: [{ household_id: 'household-9', households: { id: 'household-9', name: 'Cached family' } }],
                error: null,
            });
            await vi.waitFor(() => expect(service.ready()).toBe(true));
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-9',
                name: 'Cached family',
            });
        });

        it('opens on Personal when verification rejects the cached Household before readiness', async () => {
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

            expect(service.ready()).toBe(false);
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-9',
                name: 'Gone',
            });

            await vi.waitFor(() => expect(service.ready()).toBe(true));
            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(service.selectionStatus()).toBe('verified');
            expect(service.error()).toBeNull();
            expect(localStorage.getItem(HOUSEHOLD_CONTEXT_STORAGE_KEY)).toBeNull();
            expect(localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY)).toBeNull();
        });

        it('becomes ready with the saved Household unverified when startup verification fails offline', async () => {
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

            expect(service.ready()).toBe(false);

            await vi.waitFor(() => expect(service.ready()).toBe(true));
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
            expect(service.selectionStatus()).toBe('unverified');
            expect(service.error()).toBe('Could not verify Household membership. Showing saved data only.');
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
        });

        it('does not re-emit the restored Household when verification matches it', async () => {
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = {
                data: [{ household_id: 'household-1', households: { id: 'household-1', name: 'Family' } }],
                error: null,
            };
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            const restored = service.activeContext();

            await vi.waitFor(() => expect(service.selectionStatus()).toBe('verified'));
            await vi.waitFor(() => expect(service.ready()).toBe(true));

            expect(service.activeContext()).toBe(restored);
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
        });
    });

    describe('startup readiness recovery', () => {
        afterEach(() => {
            vi.useRealTimers();
        });

        it('offers recovery when authentication never resolves and retries session restoration', async () => {
            vi.useFakeTimers();
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            expect(service.ready()).toBe(false);
            expect(service.startupRecovery()).toBeNull();

            await vi.advanceTimersByTimeAsync(HOUSEHOLD_STARTUP_TIMEOUT_MS);

            expect(service.startupRecovery()).toBe('auth');
            expect(service.ready()).toBe(false);

            vi.useRealTimers();
            restoreSession.mockImplementationOnce(async () => {
                user.set(testUser);
                initialized.set(true);
            });
            await service.retryStartup();
            TestBed.tick();

            expect(restoreSession).toHaveBeenCalledOnce();
            expect(service.ready()).toBe(true);
            expect(service.startupRecovery()).toBeNull();
            expect(service.activeContext()).toEqual({ kind: 'personal' });
        });

        it('enters Personal when continuing after an authentication stall', async () => {
            vi.useFakeTimers();
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await vi.advanceTimersByTimeAsync(HOUSEHOLD_STARTUP_TIMEOUT_MS);

            service.continueWithSavedContext();

            expect(service.ready()).toBe(true);
            expect(service.startupRecovery()).toBeNull();
            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(service.error()).toBeNull();
        });

        it('offers recovery when the first verification stalls and retries verification', async () => {
            vi.useFakeTimers();
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            eq.mockImplementationOnce(() => new Promise(() => undefined));
            membershipResult = {
                data: [{ household_id: 'household-1', households: { id: 'household-1', name: 'Family' } }],
                error: null,
            };
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            expect(service.ready()).toBe(false);

            await vi.advanceTimersByTimeAsync(HOUSEHOLD_STARTUP_TIMEOUT_MS);

            expect(service.startupRecovery()).toBe('membership');
            expect(service.ready()).toBe(false);
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });

            vi.useRealTimers();
            await service.retryStartup();

            expect(service.ready()).toBe(true);
            expect(service.startupRecovery()).toBeNull();
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
            expect(service.selectionStatus()).toBe('verified');
        });

        it('enters with the saved Household unverified when continuing after a verification stall', async () => {
            vi.useFakeTimers();
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            eq.mockImplementationOnce(() => new Promise(() => undefined));
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await vi.advanceTimersByTimeAsync(HOUSEHOLD_STARTUP_TIMEOUT_MS);
            expect(service.startupRecovery()).toBe('membership');

            service.continueWithSavedContext();

            expect(service.ready()).toBe(true);
            expect(service.startupRecovery()).toBeNull();
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
            expect(service.selectionStatus()).toBe('unverified');
        });

        it('becomes ready on Personal when signing out during pending startup verification', async () => {
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            eq.mockImplementationOnce(() => new Promise(() => undefined));
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            expect(service.ready()).toBe(false);

            user.set(null);
            TestBed.tick();

            expect(service.ready()).toBe(true);
            expect(service.activeContext()).toEqual({ kind: 'personal' });
            expect(service.startupRecovery()).toBeNull();
        });
    });

    describe('manual refresh and resuming the app', () => {
        function setDocumentVisibility(state: DocumentVisibilityState): void {
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => state,
            });
        }

        function verifiedMemberships(...memberships: Array<{ id: string; name: string }>): {
            data: unknown;
            error: null;
        } {
            return {
                data: memberships.map((membership) => ({
                    household_id: membership.id,
                    households: { id: membership.id, name: membership.name },
                })),
                error: null,
            };
        }

        async function flushMicrotasks(): Promise<void> {
            for (let index = 0; index < 8; index++) {
                await Promise.resolve();
            }
        }

        afterEach(() => {
            delete (document as unknown as Record<string, unknown>)['visibilityState'];
            vi.useRealTimers();
        });

        it('awaits the active Household before refreshing the rest', async () => {
            const resolvers = new Map<string, () => void>();
            const processHousehold = vi.fn((scope: { householdId: string }) => new Promise<void>((resolve) => {
                resolvers.set(scope.householdId, resolve);
            }));
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-2', 'Two'),
            );
            membershipResult = verifiedMemberships(
                { id: 'household-1', name: 'One' },
                { id: 'household-2', name: 'Two' },
            );
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);

            const refresh = service.refreshData();
            await flushMicrotasks();
            expect(processHousehold).toHaveBeenCalledTimes(1);
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-2',
            });

            resolvers.get('household-2')!();
            await flushMicrotasks();
            expect(processHousehold).toHaveBeenCalledTimes(2);
            expect(processHousehold).toHaveBeenLastCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });

            let resolved = false;
            void refresh.then(() => { resolved = true; });
            await Promise.resolve();
            expect(resolved).toBe(false);

            resolvers.get('household-1')!();
            await refresh;
        });

        it('refreshes the saved Household while membership is unverified', async () => {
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

            await service.refreshData();

            expect(processHousehold).toHaveBeenCalledOnce();
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
            expect(service.selectionStatus()).toBe('unverified');
            expect(service.error()).toBe('Could not verify Household membership. Showing saved data only.');
        });

        it('does nothing when signed out or when there is no Household to refresh', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            initialized.set(true);
            const signedOutService = TestBed.inject(HouseholdContextService);

            await signedOutService.refreshData();
            expect(processHousehold).not.toHaveBeenCalled();

            user.set(testUser);
            await signedOutService.refreshData();
            expect(processHousehold).not.toHaveBeenCalled();
        });

        it('refreshes Household data when the app becomes visible again', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = verifiedMemberships({ id: 'household-1', name: 'Family' });
            user.set(testUser);
            initialized.set(true);
            TestBed.inject(HouseholdContextService);

            setDocumentVisibility('hidden');
            document.dispatchEvent(new Event('visibilitychange'));
            await Promise.resolve();
            expect(eq).not.toHaveBeenCalled();
            expect(processHousehold).not.toHaveBeenCalled();

            setDocumentVisibility('visible');
            document.dispatchEvent(new Event('visibilitychange'));
            await flushMicrotasks();

            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
            expect(eq).toHaveBeenCalledOnce();
        });

        it('refreshes Household data when connectivity returns', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = verifiedMemberships({ id: 'household-1', name: 'Family' });
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);

            window.dispatchEvent(new Event('online'));

            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            }));
            expect(service.error()).toBeNull();
        });

        it('increments the refresh version after the active Household finishes synchronizing', async () => {
            const resolvers = new Map<string, () => void>();
            const processHousehold = vi.fn((scope: { householdId: string }) => new Promise<void>((resolve) => {
                resolvers.set(scope.householdId, resolve);
            }));
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-2', 'Two'),
            );
            membershipResult = verifiedMemberships(
                { id: 'household-1', name: 'One' },
                { id: 'household-2', name: 'Two' },
            );
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);

            const refresh = service.refreshData();
            expect(service.refreshVersion()).toBe(0);
            await flushMicrotasks();
            expect(processHousehold).toHaveBeenCalledTimes(1);
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-2',
            });

            resolvers.get('household-2')!();
            await flushMicrotasks();
            expect(service.refreshVersion()).toBe(1);
            expect(processHousehold).toHaveBeenCalledTimes(2);

            let resolved = false;
            void refresh.then(() => { resolved = true; });
            await Promise.resolve();
            expect(resolved).toBe(false);

            resolvers.get('household-1')!();
            await refresh;
            expect(service.refreshVersion()).toBe(1);
        });

        it('does not increment the refresh version while the active context is Personal', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            membershipResult = verifiedMemberships({ id: 'household-1', name: 'Family' });
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);

            await service.refreshData();

            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
            expect(service.refreshVersion()).toBe(0);
        });

        it('increments the refresh version after refreshing the unverified saved Household', async () => {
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

            await service.refreshData();

            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
            expect(service.refreshVersion()).toBe(1);
        });

        it('still increments the refresh version when the active Household sync fails', async () => {
            const processHousehold = vi.fn(async () => {
                throw new Error('offline');
            });
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = verifiedMemberships({ id: 'household-1', name: 'Family' });
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);

            await service.refreshData();

            expect(service.refreshVersion()).toBe(1);
            expect(service.error()).toBeNull();
        });

        it('re-verifies on connectivity return and clears the offline error', async () => {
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
            await vi.waitFor(() => expect(service.selectionStatus()).toBe('unverified'));
            expect(service.error()).toBe('Could not verify Household membership. Showing saved data only.');
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(1));
            processHousehold.mockClear();

            membershipResult = verifiedMemberships({ id: 'household-1', name: 'Family' });
            window.dispatchEvent(new Event('online'));

            await vi.waitFor(() => expect(service.selectionStatus()).toBe('verified'));
            expect(service.error()).toBeNull();
            expect(service.memberships()).toEqual([{ id: 'household-1', name: 'Family' }]);
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            }));
            await vi.waitFor(() => expect(service.refreshVersion()).toBe(1));
        });

        it('falls back to Personal when connectivity returns and the saved Household is gone', async () => {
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
            await vi.waitFor(() => expect(service.selectionStatus()).toBe('unverified'));
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(1));
            processHousehold.mockClear();

            membershipResult = { data: [], error: null };
            window.dispatchEvent(new Event('online'));

            await vi.waitFor(() => expect(service.activeContext()).toEqual({ kind: 'personal' }));
            expect(service.selectionStatus()).toBe('verified');
            expect(service.error()).toBeNull();
            expect(service.memberships()).toEqual([]);
            expect(localStorage.getItem(HOUSEHOLD_CONTEXT_STORAGE_KEY)).toBeNull();
            expect(localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY)).toBeNull();
            expect(processHousehold).not.toHaveBeenCalled();
            expect(service.refreshVersion()).toBe(0);
        });

        it('re-verifies on resume and falls back to Personal when the Household was removed', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = verifiedMemberships(
                { id: 'household-1', name: 'Family' },
                { id: 'household-2', name: 'Office' },
            );
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await vi.waitFor(() => expect(service.selectionStatus()).toBe('verified'));
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(2));
            processHousehold.mockClear();

            membershipResult = verifiedMemberships({ id: 'household-2', name: 'Office' });
            setDocumentVisibility('visible');
            document.dispatchEvent(new Event('visibilitychange'));

            await vi.waitFor(() => expect(service.activeContext()).toEqual({ kind: 'personal' }));
            expect(service.memberships()).toEqual([{ id: 'household-2', name: 'Office' }]);
            expect(localStorage.getItem(HOUSEHOLD_CONTEXT_STORAGE_KEY)).toBeNull();
            expect(localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY)).toBeNull();
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-2',
            }));
            expect(processHousehold).not.toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
            expect(service.refreshVersion()).toBe(0);
        });

        it('re-verifies on resume and shows a renamed Household', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Old name'),
            );
            membershipResult = verifiedMemberships({ id: 'household-1', name: 'Old name' });
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await vi.waitFor(() => expect(service.selectionStatus()).toBe('verified'));
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(1));
            processHousehold.mockClear();
            const originalActive = service.activeContext();

            membershipResult = verifiedMemberships({ id: 'household-1', name: 'New name' });
            setDocumentVisibility('visible');
            document.dispatchEvent(new Event('visibilitychange'));

            await vi.waitFor(() => expect(service.activeContextLabel()).toBe('New name'));
            expect(service.activeContext()).toBe(originalActive);
            expect(service.memberships()).toEqual([{ id: 'household-1', name: 'New name' }]);
            expect(localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY))
                .toBe(savedSelection('user-1', 'household-1', 'New name'));
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            }));
        });

        it('keeps a renamed label when a later refresh falls back to unverified offline', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Old name'),
            );
            membershipResult = verifiedMemberships({ id: 'household-1', name: 'New name' });
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await vi.waitFor(() => expect(service.selectionStatus()).toBe('verified'));
            await vi.waitFor(() => expect(service.activeContextLabel()).toBe('New name'));
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(1));
            processHousehold.mockClear();

            membershipResult = { data: null, error: { message: 'offline' } };
            await service.refreshData();

            expect(service.selectionStatus()).toBe('unverified');
            expect(service.memberships()).toEqual([]);
            expect(service.activeContextLabel()).toBe('New name');
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            }));
        });

        it('re-verifies on resume and adds a newly joined Household to memberships', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = verifiedMemberships({ id: 'household-1', name: 'Family' });
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await vi.waitFor(() => expect(service.selectionStatus()).toBe('verified'));
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(1));
            processHousehold.mockClear();

            membershipResult = verifiedMemberships(
                { id: 'household-1', name: 'Family' },
                { id: 'household-2', name: 'Joined' },
            );
            setDocumentVisibility('visible');
            document.dispatchEvent(new Event('visibilitychange'));

            await vi.waitFor(() => expect(service.memberships()).toEqual([
                { id: 'household-1', name: 'Family' },
                { id: 'household-2', name: 'Joined' },
            ]));
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-2',
            }));
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
        });

        it('keeps the saved Household usable as unverified when re-verification fails offline', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = verifiedMemberships({ id: 'household-1', name: 'Family' });
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await vi.waitFor(() => expect(service.selectionStatus()).toBe('verified'));
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledTimes(1));
            processHousehold.mockClear();

            membershipResult = { data: null, error: { message: 'offline' } };
            setDocumentVisibility('visible');
            document.dispatchEvent(new Event('visibilitychange'));

            await vi.waitFor(() => expect(service.selectionStatus()).toBe('unverified'));
            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
            expect(service.memberships()).toEqual([]);
            expect(service.error()).toBe('Could not verify Household membership. Showing saved data only.');
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            }));
            await vi.waitFor(() => expect(service.refreshVersion()).toBe(1));
        });

        it('shares one verification and sync pass across simultaneous triggers', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = verifiedMemberships({ id: 'household-1', name: 'Family' });
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);

            setDocumentVisibility('visible');
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new Event('online'));
            const first = service.refreshData();
            const second = service.refreshData();

            expect(second).toBe(first);
            await first;

            expect(eq).toHaveBeenCalledOnce();
            expect(processHousehold).toHaveBeenCalledOnce();
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
            expect(service.refreshVersion()).toBe(1);
        });

        it('resolves the refresh when membership verification hangs', async () => {
            vi.useFakeTimers();
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            eq.mockImplementationOnce(() => new Promise(() => undefined));
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);

            let resolved = false;
            const refresh = service.refreshData().then(() => { resolved = true; });
            await flushMicrotasks();
            expect(resolved).toBe(false);

            await vi.advanceTimersByTimeAsync(HOUSEHOLD_REFRESH_TIMEOUT_MS);
            await refresh;

            expect(resolved).toBe(true);
            expect(service.loading()).toBe(false);
            expect(processHousehold).not.toHaveBeenCalled();
        });

        it('resolves the refresh when a Household sync hangs', async () => {
            vi.useFakeTimers();
            const processHousehold = vi.fn(() => new Promise<void>(() => undefined));
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            membershipResult = verifiedMemberships({ id: 'household-1', name: 'Family' });
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);

            let resolved = false;
            const refresh = service.refreshData().then(() => { resolved = true; });
            await flushMicrotasks();
            expect(processHousehold).toHaveBeenCalledOnce();
            expect(resolved).toBe(false);

            await vi.advanceTimersByTimeAsync(HOUSEHOLD_REFRESH_TIMEOUT_MS);
            await refresh;

            expect(resolved).toBe(true);
            expect(service.refreshVersion()).toBe(0);
        });

        it('contains a thrown membership verification error with the offline rules', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            localStorage.setItem(
                HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY,
                savedSelection('user-1', 'household-1', 'Family'),
            );
            eq.mockImplementationOnce(() => Promise.reject(new Error('Failed to fetch')));
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);

            await expect(service.refreshData()).resolves.toBeUndefined();

            expect(service.activeContext()).toEqual({
                kind: 'household',
                id: 'household-1',
                name: 'Family',
            });
            expect(service.selectionStatus()).toBe('unverified');
            expect(service.error()).toBe('Could not verify Household membership. Showing saved data only.');
            expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            });
            expect(service.refreshVersion()).toBe(1);
        });

        it('keeps the refresh version unchanged for startup verification and activation', async () => {
            const processHousehold = vi.fn(async () => undefined);
            TestBed.overrideProvider(HouseholdSyncEngine, { useValue: { processHousehold } });
            membershipResult = {
                data: [{ household_id: 'household-1', households: { id: 'household-1', name: 'Family' } }],
                error: null,
            };
            user.set(testUser);
            initialized.set(true);
            const service = TestBed.inject(HouseholdContextService);
            TestBed.tick();
            await vi.waitFor(() => expect(processHousehold).toHaveBeenCalledWith({
                accountId: 'user-1',
                householdId: 'household-1',
            }));

            await service.selectContext({ kind: 'household', id: 'household-1' });
            await vi.waitFor(() => expect(processHousehold.mock.calls.length).toBeGreaterThanOrEqual(2));

            expect(service.refreshVersion()).toBe(0);
        });
    });
});
