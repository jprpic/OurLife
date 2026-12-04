import { Injectable, effect, inject, signal } from '@angular/core';

import { AuthService } from './auth.service';

export const HOUSEHOLD_CONTEXT_STORAGE_KEY = 'ourlife-active-household-id';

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

@Injectable({ providedIn: 'root' })
export class HouseholdContextService {
    private readonly auth = inject(AuthService);
    private revision = 0;

    readonly activeContext = signal<ActiveContext>({ kind: 'personal' });
    readonly memberships = signal<HouseholdMembership[]>([]);
    readonly loading = signal(false);
    readonly error = signal<string | null>(null);

    constructor() {
        effect(() => {
            const initialized = this.auth.initialized();
            const user = this.auth.user();

            this.revision++;
            if (!initialized) return;

            if (!user) {
                this.activeContext.set({ kind: 'personal' });
                this.memberships.set([]);
                this.loading.set(false);
                this.error.set(null);
                return;
            }

            this.activeContext.set({ kind: 'personal' });
            this.memberships.set([]);
            this.error.set(null);
            void this.refreshMemberships();
        });
    }

    async refreshMemberships(): Promise<void> {
        const initialized = this.auth.initialized();
        const user = this.auth.user();
        if (!initialized || !user) {
            this.activeContext.set({ kind: 'personal' });
            this.memberships.set([]);
            this.loading.set(false);
            this.error.set(null);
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

        if (error) {
            this.activeContext.set({ kind: 'personal' });
            this.memberships.set([]);
            this.loading.set(false);
            this.error.set('Could not load Household memberships.');
            return;
        }

        const memberships = this.parseMemberships(data);
        this.memberships.set(memberships);
        this.loading.set(false);

        const savedId = this.readSavedHouseholdId();
        if (!savedId) {
            this.activeContext.set({ kind: 'personal' });
            return;
        }

        const matchingMembership = memberships.find((membership) => membership.id === savedId);
        if (matchingMembership) {
            this.activeContext.set({
                kind: 'household',
                id: matchingMembership.id,
                name: matchingMembership.name,
            });
        } else {
            try {
                this.removeSavedHouseholdId();
            } catch {
                // Keep Personal active even if storage cannot clear a stale ID.
            }
            this.activeContext.set({ kind: 'personal' });
        }
    }

    async selectContext(request: ContextSelectionRequest): Promise<ContextSelectionResult> {
        if (request.kind === 'personal') {
            try {
                this.removeSavedHouseholdId();
            } catch {
                return 'persistence-failure';
            }
            this.activeContext.set({ kind: 'personal' });
            return 'selected';
        }

        const membership = this.memberships().find((item) => item.id === request.id);
        if (!membership) return 'unavailable';

        try {
            this.writeSavedHouseholdId(membership.id);
        } catch {
            return 'persistence-failure';
        }

        this.activeContext.set({
            kind: 'household',
            id: membership.id,
            name: membership.name,
        });
        return 'selected';
    }

    async registerAndActivateMembership(membership: HouseholdMembership):
        Promise<'activated' | 'persistence-failure'> {
        try {
            this.writeSavedHouseholdId(membership.id);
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
        return 'activated';
    }

    reconcileRenamedHousehold(householdId: string, name: string): void {
        this.memberships.set(this.memberships().map((membership) =>
            membership.id === householdId ? { ...membership, name } : membership,
        ));
        const active = this.activeContext();
        if (active.kind === 'household' && active.id === householdId) {
            this.activeContext.set({ kind: 'household', id: householdId, name });
        }
    }

    reconcileRemovedMembership(householdId: string): void {
        this.memberships.set(this.memberships().filter((membership) => membership.id !== householdId));
        const active = this.activeContext();
        if (active.kind === 'household' && active.id === householdId) {
            try {
                this.removeSavedHouseholdId();
            } catch {
                // Personal is authoritative in memory even if stale storage cannot be cleared.
            }
            this.activeContext.set({ kind: 'personal' });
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
}
