import { Signal, computed } from '@angular/core';

import { AuthService } from '../services/auth.service';
import { HouseholdContextService } from '../services/household-context.service';
import { HouseholdSyncEngine, SyncScope } from '../services/household-sync-engine';

export type ScopedDataErrorReason = 'needs-connection' | 'unavailable-membership';

export class ScopedDataError extends Error {
    constructor(readonly reason: ScopedDataErrorReason, readonly originalCause?: unknown) {
        super(reason);
        this.name = 'ScopedDataError';
    }
}

export interface ScopedReadResult<T> {
    readonly source: 'personal' | 'local';
    readonly items: T[];
}

export type ScopedAccess =
    | { kind: 'personal' }
    | { kind: 'household'; householdId: string; scope: SyncScope; engine: HouseholdSyncEngine };

/**
 * Resolves which data scope a service call runs in. Checks run in order:
 * Personal/missing context, removed verified membership (reconciled then rejected),
 * missing engine/account, then Household access. The membership guard is skipped while
 * the restored Household context is unverified.
 */
export function resolveScopedAccess(
    context: HouseholdContextService | null,
    auth: AuthService | null,
    syncEngine: HouseholdSyncEngine | null,
): ScopedAccess {
    if (!context) return { kind: 'personal' };
    const active = context.activeContext();
    if (active.kind !== 'household') return { kind: 'personal' };
    const selectionStatus = context.selectionStatus?.();
    if (selectionStatus !== 'unverified'
        && !context.memberships().some((membership) => membership.id === active.id)) {
        context.reconcileRemovedMembership(active.id);
        throw new ScopedDataError('unavailable-membership');
    }
    const accountId = auth?.user()?.id;
    if (!syncEngine || !accountId) throw new ScopedDataError('needs-connection');
    return {
        kind: 'household',
        householdId: active.id,
        scope: { accountId, householdId: active.id },
        engine: syncEngine,
    };
}

export function describeScopedDataError(error: unknown): string {
    if (error instanceof ScopedDataError && error.reason === 'unavailable-membership') {
        return 'This Household membership is no longer available.';
    }
    return 'Could not connect to Household data.';
}

export function householdSyncVersion(
    context: () => HouseholdContextService | null,
    syncEngine: () => HouseholdSyncEngine | null,
): Signal<number> {
    return computed(() => {
        const active = context()?.activeContext();
        return active?.kind === 'household' ? syncEngine()?.syncVersion() ?? 0 : 0;
    });
}
