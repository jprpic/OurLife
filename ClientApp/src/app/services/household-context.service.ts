import { DestroyRef, Injectable, Optional, computed, effect, inject, signal, untracked } from '@angular/core';

import { AuthService } from './auth.service';
import { HouseholdSyncEngine } from './household-sync-engine';

export const HOUSEHOLD_CONTEXT_STORAGE_KEY = 'ourlife-active-household-id';
export const HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY = 'ourlife-active-household-selection';
/** Upper bound for a refresh pass so callers never wait indefinitely on a hung verification or sync. */
export const HOUSEHOLD_REFRESH_TIMEOUT_MS = 10_000;
/** Upper bound for initial readiness (auth restore or first membership verification). */
export const HOUSEHOLD_STARTUP_TIMEOUT_MS = 10_000;
export type HouseholdSelectionStatus = 'verified' | 'unverified';
export type HouseholdStartupRecoveryReason = 'auth' | 'membership';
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

type MembershipVerification =
    | { kind: 'verified'; accountId: string; memberships: HouseholdMembership[] }
    | { kind: 'unverified'; accountId: string; householdId: string }
    | { kind: 'superseded' }
    | { kind: 'signed-out' }
    | { kind: 'failed' };

/**
 * Context identity is kind and Household id. A Household rename changes display data
 * only, so it must not re-emit the active context and restart pages.
 */
function sameActiveContext(current: ActiveContext, next: ActiveContext): boolean {
    if (current.kind === 'personal') return next.kind === 'personal';
    return next.kind === 'household' && current.id === next.id;
}

@Injectable({ providedIn: 'root' })
export class HouseholdContextService {
    private readonly auth = inject(AuthService);
    private readonly destroyRef = inject(DestroyRef);
    private revision = 0;
    private refreshInFlight: Promise<void> | null = null;
    private startupTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly syncEngine: HouseholdSyncEngine | null;
    private readonly activeHouseholdNameSource = signal<string | null>(null);
    readonly activeContext = signal<ActiveContext>({ kind: 'personal' }, { equal: sameActiveContext });
    readonly memberships = signal<HouseholdMembership[]>([]);
    /**
     * Display label for the active context: "Personal" or the latest known name of the
     * active Household. It stays fresh across renames and verification even though the
     * identity-only `activeContext` signal does not re-emit on a rename.
     */
    readonly activeContextLabel = computed(() => {
        const active = this.activeContext();
        if (active.kind === 'personal') return 'Personal';
        const membership = this.memberships().find((item) => item.id === active.id);
        return membership?.name ?? this.activeHouseholdNameSource() ?? active.name;
    });
    readonly loading = signal(false);
    readonly error = signal<string | null>(null);
    readonly selectionStatus = signal<HouseholdSelectionStatus>('verified');
    /**
     * False until authentication has been restored, any saved Household selection has
     * been applied, and (when a cached Household was restored) the bounded first
     * membership verification has settled. Consumers must wait for this before reading
     * `activeContext` so they never act on the transient Personal default.
     */
    readonly ready = signal(false);
    /**
     * Set when initial readiness stalls past its bound, so the startup surface can offer
     * Retry and Continue with saved data instead of waiting forever. Only meaningful
     * while `ready` is false.
     */
    readonly startupRecovery = signal<HouseholdStartupRecoveryReason | null>(null);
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
            if (!initialized) {
                this.armStartupTimeout('auth');
                return;
            }

            if (!user) {
                this.resetToPersonal();
                this.markReady();
                return;
            }

            if (untracked(() => this.ready())) {
                if (!this.restoreSavedHousehold(user.id)) {
                    this.resetToPersonal();
                }
                void this.refreshMemberships();
                return;
            }

            if (!this.restoreSavedHousehold(user.id)) {
                this.resetToPersonal();
                this.markReady();
                void this.refreshMemberships();
                return;
            }

            // A cached Household was restored: keep the splash until the bounded first
            // verification resolves so the shell opens with the correct context.
            this.armStartupTimeout('membership');
            void this.verifyRestoredHouseholdForStartup();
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
            this.clearStartupTimeout();
            document.removeEventListener('visibilitychange', onVisibilityChange);
            window.removeEventListener('online', onOnline);
        });
    }

    /**
     * Re-verifies Household membership and then synchronizes Household data for every
     * verified Household, or for the saved Household when offline verification keeps it
     * usable as unverified.
     *
     * Overlapping calls share the same pass. The returned promise is bounded so a hung
     * verification or sync cannot block a caller forever, and failures are contained so
     * a later trigger can retry.
     */
    refreshData(): Promise<void> {
        if (!this.auth.initialized() || !this.auth.user()) return Promise.resolve();
        if (this.refreshInFlight) return this.refreshInFlight;

        const bounded = this.boundRefresh(this.runRefreshPass());
        this.refreshInFlight = bounded;
        void bounded.then(() => {
            if (this.refreshInFlight === bounded) this.refreshInFlight = null;
        });
        return bounded;
    }

    /**
     * Verifies Household membership and updates the membership list and active selection.
     *
     * Used by the context sheet, startup, and write-flow retries. Starts a background
     * synchronization of verified Households and never changes the refresh generation.
     */
    async refreshMemberships(): Promise<void> {
        const verification = await this.verifyMemberships();
        this.settleStartupFromVerification(verification);
        if (verification.kind === 'verified') {
            this.synchronizeVerifiedHouseholds(verification.accountId, verification.memberships);
        } else if (verification.kind === 'unverified') {
            void this.synchronizeHousehold(verification.accountId, verification.householdId);
        }
    }

    /**
     * Re-attempts the stalled startup step (auth restoration or the first membership
     * verification) within a fresh bound. Never rejects.
     */
    async retryStartup(): Promise<void> {
        if (this.ready()) {
            this.startupRecovery.set(null);
            return;
        }
        this.startupRecovery.set(null);

        if (!this.auth.initialized()) {
            this.armStartupTimeout('auth');
            await this.auth.restoreSession();
            return;
        }

        const user = this.auth.user();
        if (!user) {
            this.resetToPersonal();
            this.markReady();
            return;
        }

        if (!this.restoreSavedHousehold(user.id)) {
            this.resetToPersonal();
            this.markReady();
            void this.refreshMemberships();
            return;
        }

        this.armStartupTimeout('membership');
        await this.verifyRestoredHouseholdForStartup();
    }

    /**
     * Enters the shell with the locally saved context (the restored Household when one is
     * saved for the signed-in account, otherwise Personal) so the menu and refresh/reload
     * path are reachable after a stalled startup.
     */
    continueWithSavedContext(): void {
        if (this.ready()) {
            this.startupRecovery.set(null);
            return;
        }

        const user = this.auth.initialized() ? this.auth.user() : null;
        if (user && this.restoreSavedHousehold(user.id)) {
            // The saved Household stays usable as unverified, as in the offline rule.
        } else {
            this.resetToPersonal();
        }
        this.markReady();
    }

    private async verifyRestoredHouseholdForStartup(): Promise<void> {
        const verification = await this.verifyMemberships();
        this.settleStartupFromVerification(verification);
        if (verification.kind === 'verified') {
            this.synchronizeVerifiedHouseholds(verification.accountId, verification.memberships);
        } else if (verification.kind === 'unverified') {
            void this.synchronizeHousehold(verification.accountId, verification.householdId);
        }
    }

    /**
     * Any settled verification can unblock a pending startup, including one started by a
     * refresh or resume trigger that superseded the startup verification.
     */
    private settleStartupFromVerification(verification: MembershipVerification): void {
        if (verification.kind === 'superseded') return;
        if (!this.auth.initialized()) return;
        if (!this.ready()) this.markReady();
    }

    private armStartupTimeout(reason: HouseholdStartupRecoveryReason): void {
        this.clearStartupTimeout();
        this.startupTimer = setTimeout(() => {
            this.startupTimer = null;
            if (this.ready()) return;
            this.startupRecovery.set(reason);
            this.loading.set(false);
        }, HOUSEHOLD_STARTUP_TIMEOUT_MS);
    }

    private clearStartupTimeout(): void {
        if (this.startupTimer === null) return;
        clearTimeout(this.startupTimer);
        this.startupTimer = null;
    }

    private markReady(): void {
        this.clearStartupTimeout();
        this.startupRecovery.set(null);
        this.ready.set(true);
    }

    private async runRefreshPass(): Promise<void> {
        try {
            const verification = await this.verifyMemberships();
            this.settleStartupFromVerification(verification);
            if (verification.kind === 'verified') {
                const active = this.activeContext();
                const activeMembershipId = active.kind === 'household' ? active.id : undefined;
                await this.synchronizeMemberships(
                    verification.accountId,
                    verification.memberships,
                    activeMembershipId
                        ? () => this.incrementRefreshVersionFor(activeMembershipId)
                        : undefined,
                );
                return;
            }
            if (verification.kind === 'unverified') {
                await this.synchronizeHousehold(verification.accountId, verification.householdId);
                this.incrementRefreshVersionFor(verification.householdId);
            }
        } catch {
            // A failed or unexpected refresh is contained; a later trigger retries.
            this.loading.set(false);
        }
    }

    private boundRefresh(pass: Promise<void>): Promise<void> {
        return new Promise<void>((resolve) => {
            let settled = false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const finish = (timedOut: boolean): void => {
                if (settled) return;
                settled = true;
                if (timer !== undefined) clearTimeout(timer);
                if (timedOut) this.loading.set(false);
                resolve();
            };
            timer = setTimeout(() => finish(true), HOUSEHOLD_REFRESH_TIMEOUT_MS);
            pass.then(() => finish(false), () => finish(false));
        });
    }

    private async verifyMemberships(): Promise<MembershipVerification> {
        const initialized = this.auth.initialized();
        const user = this.auth.user();
        if (!initialized || !user) {
            this.resetToPersonal();
            return { kind: 'signed-out' };
        }

        const requestRevision = ++this.revision;
        this.loading.set(true);
        this.error.set(null);

        let data: unknown;
        let error: { message?: string } | null;
        try {
            const response = await this.auth.client
                .from('household_members')
                .select('household_id, households(id, name)')
                .eq('user_id', user.id);
            data = response.data;
            error = response.error;
        } catch (thrown) {
            data = null;
            error = { message: thrown instanceof Error ? thrown.message : 'fetch failed' };
        }

        if (requestRevision !== this.revision) return { kind: 'superseded' };
        if (!this.auth.initialized() || this.auth.user()?.id !== user.id) {
            this.resetToPersonal();
            return { kind: 'signed-out' };
        }

        if (error) {
            const saved = this.readSavedHouseholdSelection();
            if (this.isNetworkError(error) && saved?.accountId === user.id) {
                this.memberships.set([]);
                this.setActiveHousehold(saved.householdId, saved.name);
                this.selectionStatus.set('unverified');
                this.loading.set(false);
                this.error.set('Could not verify Household membership. Showing saved data only.');
                return {
                    kind: 'unverified',
                    accountId: user.id,
                    householdId: saved.householdId,
                };
            }
            this.resetToPersonal('Could not load Household memberships.');
            return { kind: 'failed' };
        }

        const memberships = this.parseMemberships(data);
        this.memberships.set(memberships);
        this.loading.set(false);
        this.error.set(null);
        this.resolveVerifiedSelection(user.id, memberships);
        return { kind: 'verified', accountId: user.id, memberships };
    }

    async selectContext(request: ContextSelectionRequest): Promise<ContextSelectionResult> {
        if (request.kind === 'personal') {
            if (!this.clearSavedHouseholdSelection()) return 'persistence-failure';
            this.setActivePersonal();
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

        this.setActiveHousehold(membership.id, membership.name);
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
        this.setActiveHousehold(membership.id, membership.name);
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
            this.setActiveHousehold(householdId, name);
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
            this.setActivePersonal();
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

        this.setActiveHousehold(saved.householdId, saved.name);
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
        this.setActiveHousehold(matchingMembership.id, matchingMembership.name);
        this.selectionStatus.set('verified');
    }

    private resetToPersonal(
        error: string | null = null,
        options: { retainMemberships?: boolean } = {},
    ): void {
        this.setActivePersonal();
        if (!options.retainMemberships) this.memberships.set([]);
        this.loading.set(false);
        this.selectionStatus.set('verified');
        this.error.set(error);
    }

    private setActiveHousehold(id: string, name: string): void {
        this.activeHouseholdNameSource.set(name);
        this.activeContext.set({ kind: 'household', id, name });
    }

    private setActivePersonal(): void {
        this.activeHouseholdNameSource.set(null);
        this.activeContext.set({ kind: 'personal' });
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
     * The active Household is processed to completion first; the remaining Households
     * are then started independently and never awaited, so one scope can neither block
     * nor fail another. Callers must not wait for this work: membership notification
     * never gates on sync.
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
