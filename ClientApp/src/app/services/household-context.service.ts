import { DestroyRef, Injectable, Optional, effect, inject, signal } from '@angular/core';

import { AuthService } from './auth.service';
import { HouseholdSyncEngine } from './household-sync-engine';

export const HOUSEHOLD_CONTEXT_STORAGE_KEY = 'ourlife-active-household-id';
export const HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY = 'ourlife-active-household-selection';
export type HouseholdSelectionStatus = 'verified' | 'unverified';
type SavedHouseholdSelection = { accountId: string; householdId: string; name: string };

export type PersonalContext = { kind: 'personal' };
export type HouseholdContext = { kind: 'household'; id: string; name: string };
export type ActiveContext = PersonalContext | HouseholdContext;
export type HouseholdMembership = { id: string; name: string };
export type ContextSelectionRequest =
    | PersonalContext
    | { kind: 'household'; id: string };
export type ContextSelectionResult =
    | 'selected'
    | 'unavailable'
    | 'persistence-failure';

/**
 * Prevents spurious context notifications when verification resolves to the same
 * Household (same id and name) that was already restored from local storage.
 */
function sameActiveContext(current: ActiveContext, next: ActiveContext): boolean {
    if (current.kind === 'personal') return next.kind === 'personal';
    return next.kind === 'household'
        && current.id === next.id
        && current.name === next.name;
}

@Injectable({ providedIn: 'root' })
export class HouseholdContextService {
    private readonly auth = inject(AuthService);
    private readonly destroyRef = inject(DestroyRef);
    private revision = 0;
    private readonly syncEngine: HouseholdSyncEngine | null;
    readonly activeContext = signal<ActiveContext>({ kind: 'personal' }, { equal: sameActiveContext });
    readonly memberships = signal<HouseholdMembership[]>([]);
    readonly loading = signal(false);
    readonly error = signal<string | null>(null);
    readonly selectionStatus = signal<HouseholdSelectionStatus>('verified');
    /**
     * False until authentication has been restored and any saved Household selection
     * has been applied. Consumers must wait for this before reading `activeContext`
     * so they never act on the transient Personal default.
     */
    readonly ready = signal(false);
    /**
     * Increments after a refresh pass finishes synchronizing the Household that is
     * active at settle time, so visible surfaces can re-read Household data and render
     * remote changes in place. Local writes settle through the sync engine's
     * `syncVersion` and never change this generation.
     */
    readonly refreshVersion = signal(0);

    constructor(@Optional() syncEngine: HouseholdSyncEngine | null = null) {
        this.syncEngine = syncEngine;
        effect(() => {
            const initialized = this.auth.initialized();
            const user = this.auth.user();

            this.revision++;
            if (!initialized) return;

            if (!user) {
                this.resetToPersonal();
                this.ready.set(true);
                return;
            }

            if (!this.restoreSavedHousehold(user.id)) {
                this.resetToPersonal();
            }
            this.ready.set(true);
            void this.refreshMemberships();
        });

        // The app has no realtime channel, so catch up whenever it returns to the
        // foreground or regains connectivity.
        const onVisibilityChange = (): void => {
            if (document.visibilityState !== 'visible') return;
            void this.refreshData();
        };
        const onOnline = (): void => {
            void this.refreshData();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('online', onOnline);
        this.destroyRef.onDestroy(() => {
            document.removeEventListener('visibilitychange', onVisibilityChange);
            window.removeEventListener('online', onOnline);
        });
    }

    /**
     * Flushes pending Household changes and pulls the latest server state for every
     * known Household, awaiting completion. Best-effort: sync failures are contained
     * per Household and never reject this call.
     */
    async refreshData(): Promise<void> {
        const user = this.auth.user();
        if (!this.auth.initialized() || !user) return;

        const active = this.activeContext();
        const memberships = this.memberships();
        if (memberships.length > 0) {
            const activeMembershipId = active.kind === 'household'
                ? memberships.find((membership) => membership.id === active.id)?.id
                : undefined;
            await this.synchronizeMemberships(
                user.id,
                memberships,
                activeMembershipId
                    ? () => this.incrementRefreshVersionFor(activeMembershipId)
                    : undefined,
            );
            return;
        }

        if (this.selectionStatus() !== 'unverified') return;
        const saved = this.readSavedHouseholdSelection();
        if (saved?.accountId === user.id) {
            await this.synchronizeHousehold(user.id, saved.householdId);
            this.incrementRefreshVersionFor(saved.householdId);
        }
    }

    async refreshMemberships(): Promise<void> {
        const initialized = this.auth.initialized();
        const user = this.auth.user();
        if (!initialized || !user) {
            this.resetToPersonal();
            return;
        }

        const requestRevision = ++this.revision;
        this.loading.set(true);
        this.error.set(null);

        const { data, error } = await this.auth.client
            .from('household_members')
            .select('household_id, households(id, name)')
            .eq('user_id', user.id);

        if (requestRevision !== this.revision) return;
        if (!this.auth.initialized() || this.auth.user()?.id !== user.id) {
            this.resetToPersonal();
            return;
        }

        if (error) {
            const saved = this.readSavedHouseholdSelection();
            if (this.isNetworkError(error) && saved?.accountId === user.id) {
                this.memberships.set([]);
                this.activeContext.set({
                    kind: 'household',
                    id: saved.householdId,
                    name: saved.name,
                });
                this.selectionStatus.set('unverified');
                this.loading.set(false);
                this.error.set('Could not verify Household membership. Showing saved data only.');
                void this.synchronizeHousehold(user.id, saved.householdId);
                return;
            }
            this.resetToPersonal('Could not load Household memberships.');
            return;
        }

        const memberships = this.parseMemberships(data);
        this.memberships.set(memberships);
        this.loading.set(false);
        this.error.set(null);
        this.synchronizeVerifiedHouseholds(user.id, memberships);
        this.resolveVerifiedSelection(user.id, memberships);
    }

    async selectContext(request: ContextSelectionRequest): Promise<ContextSelectionResult> {
        if (request.kind === 'personal') {
            if (!this.clearSavedHouseholdSelection()) return 'persistence-failure';
            this.activeContext.set({ kind: 'personal' });
            this.selectionStatus.set('verified');
            return 'selected';
        }

        const membership = this.memberships().find((item) => item.id === request.id);
        if (!membership) return 'unavailable';

        let accountId: string | undefined;
        try {
            this.writeSavedHouseholdId(membership.id);
            const user = this.auth.user();
            if (user) {
                accountId = user.id;
                this.writeSavedHouseholdSelection(user.id, membership);
            }
        } catch {
            return 'persistence-failure';
        }

        this.activeContext.set({
            kind: 'household',
            id: membership.id,
            name: membership.name,
        });
        this.selectionStatus.set('verified');
        this.scheduleSync(accountId, membership.id);
        return 'selected';
    }

    async registerAndActivateMembership(membership: HouseholdMembership):
        Promise<'activated' | 'persistence-failure'> {
        let accountId: string | undefined;
        try {
            this.writeSavedHouseholdId(membership.id);
            const user = this.auth.user();
            if (user) {
                accountId = user.id;
                this.writeSavedHouseholdSelection(user.id, membership);
            }
        } catch {
            return 'persistence-failure';
        }

        if (!this.memberships().some((item) => item.id === membership.id)) {
            this.memberships.set([...this.memberships(), membership]);
        }
        this.activeContext.set({
            kind: 'household',
            id: membership.id,
            name: membership.name,
        });
        this.selectionStatus.set('verified');
        this.scheduleSync(accountId, membership.id);
        return 'activated';
    }

    reconcileRenamedHousehold(householdId: string, name: string): void {
        this.memberships.set(this.memberships().map((membership) =>
            membership.id === householdId ? { ...membership, name } : membership,
        ));
        const active = this.activeContext();
        if (active.kind === 'household' && active.id === householdId) {
            this.activeContext.set({ kind: 'household', id: householdId, name });
            const user = this.auth.user();
            if (user) this.writeSavedHouseholdSelection(user.id, { id: householdId, name });
        }
    }

    reconcileRemovedMembership(householdId: string): void {
        this.memberships.set(this.memberships().filter((membership) => membership.id !== householdId));
        const active = this.activeContext();
        if (active.kind === 'household' && active.id === householdId) {
            // Personal is authoritative in memory even if stale storage cannot be cleared.
            this.clearSavedHouseholdSelection();
            this.activeContext.set({ kind: 'personal' });
            this.selectionStatus.set('verified');
        }
    }

    private restoreSavedHousehold(accountId: string): boolean {
        const saved = this.readSavedHouseholdSelection();
        if (!saved || saved.accountId !== accountId) return false;

        try {
            if (this.readSavedHouseholdId() !== saved.householdId) {
                this.writeSavedHouseholdId(saved.householdId);
            }
        } catch {
            // The account-scoped selection record still restores the context.
        }

        this.activeContext.set({
            kind: 'household',
            id: saved.householdId,
            name: saved.name,
        });
        this.memberships.set([]);
        this.selectionStatus.set('unverified');
        this.error.set(null);
        return true;
    }

    private resolveVerifiedSelection(accountId: string, memberships: HouseholdMembership[]): void {
        const saved = this.readSavedHouseholdSelection();
        let savedHouseholdId: string | null = null;
        if (saved) {
            // A selection saved by another account is never restored or matched.
            if (saved.accountId === accountId) savedHouseholdId = saved.householdId;
        } else {
            savedHouseholdId = this.readSavedHouseholdId();
        }

        const matchingMembership = savedHouseholdId
            ? memberships.find((membership) => membership.id === savedHouseholdId)
            : undefined;

        if (!matchingMembership) {
            this.clearSavedHouseholdSelection();
            this.resetToPersonal(null, { retainMemberships: true });
            return;
        }

        this.writeSavedHouseholdId(matchingMembership.id);
        this.writeSavedHouseholdSelection(accountId, matchingMembership);
        this.activeContext.set({
            kind: 'household',
            id: matchingMembership.id,
            name: matchingMembership.name,
        });
        this.selectionStatus.set('verified');
    }

    private resetToPersonal(
        error: string | null = null,
        options: { retainMemberships?: boolean } = {},
    ): void {
        this.activeContext.set({ kind: 'personal' });
        if (!options.retainMemberships) this.memberships.set([]);
        this.loading.set(false);
        this.selectionStatus.set('verified');
        this.error.set(error);
    }

    private clearSavedHouseholdSelection(): boolean {
        try {
            this.removeSavedHouseholdId();
            this.removeSavedHouseholdSelection();
            return true;
        } catch {
            return false;
        }
    }

    private parseMemberships(data: unknown): HouseholdMembership[] {
        if (!Array.isArray(data)) return [];

        return data.flatMap((row) => {
            if (!row || typeof row !== 'object') return [];
            const record = row as Record<string, unknown>;
            const householdId = record['household_id'];
            let household = record['households'];
            if (Array.isArray(household)) household = household[0];

            if (typeof householdId !== 'string' || !household || typeof household !== 'object') {
                return [];
            }

            const householdRecord = household as Record<string, unknown>;
            const id = householdRecord['id'];
            const name = householdRecord['name'];
            if (typeof id !== 'string' || typeof name !== 'string') return [];

            return [{ id, name }];
        });
    }

    private readSavedHouseholdId(): string | null {
        try {
            return window.localStorage.getItem(HOUSEHOLD_CONTEXT_STORAGE_KEY);
        } catch {
            return null;
        }
    }

    private writeSavedHouseholdId(id: string): void {
        window.localStorage.setItem(HOUSEHOLD_CONTEXT_STORAGE_KEY, id);
    }

    private removeSavedHouseholdId(): void {
        window.localStorage.removeItem(HOUSEHOLD_CONTEXT_STORAGE_KEY);
    }

    private readSavedHouseholdSelection(): SavedHouseholdSelection | null {
        try {
            const raw = window.localStorage.getItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw) as Partial<SavedHouseholdSelection>;
            if (
                typeof parsed.accountId !== 'string'
                || typeof parsed.householdId !== 'string'
                || typeof parsed.name !== 'string'
            ) return null;
            return {
                accountId: parsed.accountId,
                householdId: parsed.householdId,
                name: parsed.name,
            };
        } catch {
            return null;
        }
    }

    private writeSavedHouseholdSelection(accountId: string, membership: HouseholdMembership): void {
        window.localStorage.setItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY, JSON.stringify({
            accountId,
            householdId: membership.id,
            name: membership.name,
        } satisfies SavedHouseholdSelection));
    }

    private removeSavedHouseholdSelection(): void {
        window.localStorage.removeItem(HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY);
    }

    /**
     * Background synchronization trigger for the Household that just became active.
     *
     * Never awaited, so activation keeps its current latency and error behaviour. Only the
     * newly active Household is scheduled; other Households are handled by startup
     * verification and manual refresh. The engine coalesces repeated calls per scope.
     */
    private scheduleSync(accountId: string | undefined, householdId: string): void {
        if (!accountId) return;
        void this.synchronizeHousehold(accountId, householdId);
    }

    /**
     * Background synchronization trigger for every verified Household.
     *
     * The active Household (captured at trigger time, before selection resolution) is
     * processed to completion first; the remaining Households are then started
     * independently and never awaited, so one scope can neither block nor fail another.
     * Callers must not wait for this work: membership notification never gates on sync.
     */
    private synchronizeVerifiedHouseholds(
        accountId: string,
        memberships: HouseholdMembership[],
    ): void {
        void this.synchronizeMemberships(accountId, memberships);
    }

    private async synchronizeMemberships(
        accountId: string,
        memberships: HouseholdMembership[],
        onActiveSettled?: () => void,
    ): Promise<void> {
        const active = this.activeContext();
        const activeMembership = active.kind === 'household'
            ? memberships.find((membership) => membership.id === active.id)
            : undefined;
        const inactiveMemberships = activeMembership
            ? memberships.filter((membership) => membership.id !== activeMembership.id)
            : memberships;

        if (activeMembership) {
            await this.synchronizeHousehold(accountId, activeMembership.id);
            onActiveSettled?.();
        }
        await Promise.all(inactiveMemberships.map((membership) =>
            this.synchronizeHousehold(accountId, membership.id),
        ));
    }

    private async synchronizeHousehold(accountId: string, householdId: string): Promise<void> {
        if (!this.syncEngine) return;
        try {
            await this.syncEngine.processHousehold({ accountId, householdId });
        } catch {
            // A later mutation or refresh remains responsible for retrying pending work.
        }
    }

    private incrementRefreshVersionFor(householdId: string): void {
        const active = this.activeContext();
        if (active.kind !== 'household' || active.id !== householdId) return;
        this.refreshVersion.update((version) => version + 1);
    }

    private isNetworkError(error: unknown): boolean {
        if (!error || typeof error !== 'object') return false;
        if (!navigator.onLine) return true;
        const record = error as Record<string, unknown>;
        const message = typeof record['message'] === 'string' ? record['message'].toLowerCase() : '';
        const status = record['status'];
        return status === 0
            || message.includes('offline')
            || message.includes('network')
            || message.includes('fetch')
            || message.includes('connection');
    }
}
