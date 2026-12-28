import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';

import { AuthService } from '../services/auth.service';
import {
    ActiveContext,
    HouseholdContextService,
    HouseholdMembership,
    HouseholdSelectionStatus,
} from '../services/household-context.service';
import { HouseholdSyncEngine } from '../services/household-sync-engine';
import {
    describeScopedDataError,
    householdSyncVersion,
    resolveScopedAccess,
    ScopedDataError,
} from './scoped-data.utils';

function createContext(options: {
    activeContext?: ActiveContext;
    memberships?: HouseholdMembership[];
    selectionStatus?: HouseholdSelectionStatus;
} = {}) {
    return {
        activeContext: signal<ActiveContext>(
            options.activeContext ?? { kind: 'household', id: 'household-1', name: 'Family' },
        ),
        memberships: signal<HouseholdMembership[]>(
            options.memberships ?? [{ id: 'household-1', name: 'Family' }],
        ),
        selectionStatus: signal<HouseholdSelectionStatus>(options.selectionStatus ?? 'verified'),
        reconcileRemovedMembership: vi.fn(),
    };
}

function createAuth(accountId: string | null = 'user-1') {
    return { user: signal(accountId ? { id: accountId } : null) } as unknown as AuthService;
}

function createEngine(syncVersion = signal(0)) {
    return { syncVersion } as unknown as HouseholdSyncEngine;
}

function asContext(context: ReturnType<typeof createContext>): HouseholdContextService {
    return context as unknown as HouseholdContextService;
}

function captureError(error: unknown): ScopedDataError {
    expect(error).toBeInstanceOf(ScopedDataError);
    return error as ScopedDataError;
}

describe('resolveScopedAccess', () => {
    it('returns personal when there is no context or the active context is personal', () => {
        expect(resolveScopedAccess(null, createAuth(), createEngine()))
            .toEqual({ kind: 'personal' });

        const context = createContext({ activeContext: { kind: 'personal' } });
        expect(resolveScopedAccess(asContext(context), createAuth(), createEngine()))
            .toEqual({ kind: 'personal' });
        expect(context.reconcileRemovedMembership).not.toHaveBeenCalled();
    });

    it('returns household access with scope and engine for a verified membership', () => {
        const context = createContext();
        const engine = createEngine();

        expect(resolveScopedAccess(asContext(context), createAuth(), engine)).toEqual({
            kind: 'household',
            householdId: 'household-1',
            scope: { accountId: 'user-1', householdId: 'household-1' },
            engine,
        });
        expect(context.reconcileRemovedMembership).not.toHaveBeenCalled();
    });

    it('reconciles once and rejects with unavailable-membership when verified membership is missing', () => {
        const context = createContext({ memberships: [], selectionStatus: 'verified' });

        let thrown: unknown;
        try {
            resolveScopedAccess(asContext(context), createAuth(), createEngine());
        } catch (error) {
            thrown = error;
        }

        expect(captureError(thrown).reason).toBe('unavailable-membership');
        expect(context.reconcileRemovedMembership).toHaveBeenCalledTimes(1);
        expect(context.reconcileRemovedMembership).toHaveBeenCalledWith('household-1');
    });

    it('keeps household access for an unverified Household without reconciling membership', () => {
        const context = createContext({ memberships: [], selectionStatus: 'unverified' });
        const engine = createEngine();

        expect(resolveScopedAccess(asContext(context), createAuth(), engine)).toEqual({
            kind: 'household',
            householdId: 'household-1',
            scope: { accountId: 'user-1', householdId: 'household-1' },
            engine,
        });
        expect(context.reconcileRemovedMembership).not.toHaveBeenCalled();
    });

    it('rejects with needs-connection when the engine or account id is absent', () => {
        const context = createContext();

        let withoutEngine: unknown;
        try {
            resolveScopedAccess(asContext(context), createAuth(), null);
        } catch (error) {
            withoutEngine = error;
        }
        let withoutAccount: unknown;
        try {
            resolveScopedAccess(asContext(context), createAuth(null), createEngine());
        } catch (error) {
            withoutAccount = error;
        }
        let withoutAuth: unknown;
        try {
            resolveScopedAccess(asContext(context), null, createEngine());
        } catch (error) {
            withoutAuth = error;
        }

        expect(captureError(withoutEngine).reason).toBe('needs-connection');
        expect(captureError(withoutAccount).reason).toBe('needs-connection');
        expect(captureError(withoutAuth).reason).toBe('needs-connection');
    });
});

describe('describeScopedDataError', () => {
    it('maps unavailable membership to the Household membership message', () => {
        expect(describeScopedDataError(new ScopedDataError('unavailable-membership')))
            .toBe('This Household membership is no longer available.');
    });

    it('maps every other error to the generic connection message', () => {
        expect(describeScopedDataError(new ScopedDataError('needs-connection')))
            .toBe('Could not connect to Household data.');
        expect(describeScopedDataError(new Error('offline')))
            .toBe('Could not connect to Household data.');
        expect(describeScopedDataError('unknown'))
            .toBe('Could not connect to Household data.');
    });
});

describe('householdSyncVersion', () => {
    it('is 0 for Personal and mirrors the engine sync version for a Household', () => {
        const activeContext = signal<ActiveContext>({ kind: 'personal' });
        const context = { activeContext } as unknown as HouseholdContextService;
        const engineVersion = signal(2);
        const engine = { syncVersion: engineVersion } as unknown as HouseholdSyncEngine;
        const version = householdSyncVersion(() => context, () => engine);

        expect(version()).toBe(0);

        activeContext.set({ kind: 'household', id: 'household-1', name: 'Family' });
        expect(version()).toBe(2);
        engineVersion.set(3);
        expect(version()).toBe(3);

        activeContext.set({ kind: 'personal' });
        expect(version()).toBe(0);
    });

    it('is 0 when the getters return no context or no engine', () => {
        let context: HouseholdContextService | null = null;

        expect(householdSyncVersion(() => context, () => null)()).toBe(0);

        context = {
            activeContext: signal<ActiveContext>({ kind: 'household', id: 'household-1', name: 'Family' }),
        } as unknown as HouseholdContextService;
        expect(householdSyncVersion(() => context, () => null)()).toBe(0);
    });
});
