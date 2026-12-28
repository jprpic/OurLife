import { effect, signal, untracked, WritableSignal } from '@angular/core';

import { HouseholdContextService } from '../services/household-context.service';
import { StartupLoadingService } from '../services/startup-loading.service';
import { activeContextKey } from './active-context-key.utils';
import { LoadState } from './load-state.utils';
import { describeScopedDataError, ScopedReadResult } from './scoped-data.utils';
import { mergeSyncState, SyncStatusCarrier } from './sync-feedback.utils';

export interface ScopedCollectionOptions<T extends SyncStatusCarrier> {
    readonly context: HouseholdContextService;
    readonly startupLoading: StartupLoadingService;
    readonly read: () => Promise<ScopedReadResult<T>>;
    readonly syncVersion: () => number;
    /** Runs before a context-switch load starts (e.g. discard a transient removal window). */
    readonly onContextEnter?: () => void;
    /** Runs after a silent refresh applies (and after a sync-status merge). */
    readonly onRefreshApplied?: () => void;
}

/**
 * Shared list-page read lifecycle: context-entry loading, sync-status merge on settled
 * sync attempts, silent refresh reloads, startup loading reports, and error mapping.
 */
export class ScopedCollection<T extends SyncStatusCarrier> {
    readonly items: WritableSignal<T[]>;
    readonly loading: WritableSignal<boolean>;
    readonly error: WritableSignal<string | null>;
    private readonly loads: LoadState;
    private loadedContextKey: string | null = null;

    constructor(private readonly options: ScopedCollectionOptions<T>) {
        this.items = signal<T[]>([]);
        this.error = signal<string | null>(null);
        this.loads = new LoadState(() => activeContextKey(options.context.activeContext()));
        this.loading = this.loads.loading;

        effect(() => options.startupLoading.report(this.loading()));
        effect(() => {
            const contextKey = activeContextKey(options.context.activeContext());
            if (this.loadedContextKey === contextKey) return;
            this.loadedContextKey = contextKey;
            untracked(() => {
                options.onContextEnter?.();
                this.loadVisible();
            });
        });
        effect(() => {
            const version = options.syncVersion();
            if (version === 0) return;
            void this.refreshSyncState();
        });
        effect(() => {
            const version = options.context.refreshVersion();
            if (version === 0) return;
            untracked(() => void this.loadSilently());
        });
    }

    /** Supersedes in-flight reads after a local write has already updated `items`. */
    invalidate(): void {
        this.loads.invalidate();
    }

    private loadVisible(): void {
        void this.loads.load(
            () => this.options.read(),
            {
                apply: (result) => {
                    this.items.set(result.items);
                    this.error.set(null);
                },
                fail: (error) => {
                    this.items.set([]);
                    this.error.set(describeScopedDataError(error));
                },
            },
        );
    }

    private loadSilently(): Promise<void> {
        return this.loads.loadSilently(
            () => this.options.read(),
            {
                apply: (result) => {
                    this.items.set(result.items);
                    this.error.set(null);
                    this.options.onRefreshApplied?.();
                },
                fail: () => {
                    // Keep visible items; a pending first read must resolve its loading state.
                    if (this.loading()) this.loadVisible();
                },
            },
        );
    }

    /**
     * Refreshes only the sync status fields after a settled sync attempt, so the list
     * never reorders or clears while a background acknowledgment arrives.
     */
    private async refreshSyncState(): Promise<void> {
        try {
            const result = await this.options.read();
            this.items.update((current) => mergeSyncState(current, result.items));
            this.options.onRefreshApplied?.();
        } catch {
            // Keep the visible items; the next settled sync attempt refreshes the status again.
        }
    }
}
