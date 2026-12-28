import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SyncState } from '../models/sync.model';
import { ActiveContext, HouseholdContextService } from '../services/household-context.service';
import { StartupLoadingService } from '../services/startup-loading.service';
import { ScopedCollection } from './scoped-collection.utils';
import { ScopedDataError, ScopedReadResult } from './scoped-data.utils';

interface TestItem {
    id: string;
    title: string;
    syncStatus?: SyncState;
    pendingFields?: string[];
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

function settle(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

interface HarnessOptions {
    read?: () => Promise<ScopedReadResult<TestItem>>;
    onContextEnter?: () => void;
    onRefreshApplied?: () => void;
}

function createHarness(options: HarnessOptions = {}) {
    const activeContext = signal<ActiveContext>({ kind: 'personal' });
    const refreshVersion = signal(0);
    const syncVersion = signal(0);
    const context = { activeContext, refreshVersion } as unknown as HouseholdContextService;
    const startupLoading = TestBed.inject(StartupLoadingService);
    const read = options.read ?? vi.fn(async (): Promise<ScopedReadResult<TestItem>> => ({
        source: 'personal',
        items: [],
    }));
    const collection = TestBed.runInInjectionContext(() => new ScopedCollection<TestItem>({
        context,
        startupLoading,
        read,
        syncVersion: () => syncVersion(),
        onContextEnter: options.onContextEnter,
        onRefreshApplied: options.onRefreshApplied,
    }));
    return { collection, read, activeContext, refreshVersion, syncVersion, startupLoading };
}

describe('ScopedCollection', () => {
    beforeEach(() => {
        TestBed.configureTestingModule({});
    });

    afterEach(() => {
        TestBed.resetTestingModule();
    });

    it('loads on context enter and applies the result after the visible load settles', async () => {
        const pending = deferred<ScopedReadResult<TestItem>>();
        const read = vi.fn(() => pending.promise);
        const { collection } = createHarness({ read });
        expect(collection.loading()).toBe(true);

        TestBed.tick();
        expect(read).toHaveBeenCalledTimes(1);
        expect(collection.loading()).toBe(true);

        pending.resolve({ source: 'personal', items: [{ id: 'one', title: 'One' }] });
        await vi.waitFor(() => expect(collection.items()).toEqual([{ id: 'one', title: 'One' }]));

        expect(collection.loading()).toBe(false);
        expect(collection.error()).toBeNull();
    });

    it('clears items and maps the error when the visible load fails', async () => {
        const read = vi.fn(async (): Promise<ScopedReadResult<TestItem>> => {
            throw new ScopedDataError('unavailable-membership');
        });
        const { collection } = createHarness({ read });

        TestBed.tick();
        await vi.waitFor(() => expect(collection.loading()).toBe(false));

        expect(collection.items()).toEqual([]);
        expect(collection.error()).toBe('This Household membership is no longer available.');
    });

    it('ignores a superseded read resolving after a newer context read', async () => {
        const first = deferred<ScopedReadResult<TestItem>>();
        const second = deferred<ScopedReadResult<TestItem>>();
        const read = vi.fn()
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);
        const { collection, activeContext } = createHarness({ read });
        TestBed.tick();
        expect(read).toHaveBeenCalledTimes(1);

        activeContext.set({ kind: 'household', id: 'household-1', name: 'Family' });
        TestBed.tick();
        expect(read).toHaveBeenCalledTimes(2);

        first.resolve({ source: 'personal', items: [{ id: 'stale', title: 'Stale' }] });
        await settle();

        expect(collection.items()).toEqual([]);
        expect(collection.loading()).toBe(true);

        second.resolve({ source: 'local', items: [{ id: 'fresh', title: 'Fresh' }] });
        await vi.waitFor(() => expect(collection.items()).toEqual([{ id: 'fresh', title: 'Fresh' }]));
        expect(collection.loading()).toBe(false);
    });

    it('ignores an in-flight read after a local write invalidates it', async () => {
        const pending = deferred<ScopedReadResult<TestItem>>();
        const read = vi.fn(() => pending.promise);
        const { collection } = createHarness({ read });
        TestBed.tick();

        collection.items.set([{ id: 'local', title: 'Local write' }]);
        collection.invalidate();
        collection.loading.set(false);

        pending.resolve({ source: 'personal', items: [{ id: 'stale', title: 'Stale' }] });
        await settle();

        expect(collection.items()).toEqual([{ id: 'local', title: 'Local write' }]);
        expect(collection.error()).toBeNull();
        expect(collection.loading()).toBe(false);
    });

    it('merges only sync status on syncVersion changes and runs onRefreshApplied after the merge', async () => {
        const read = vi.fn()
            .mockResolvedValueOnce({
                source: 'personal',
                items: [{ id: 'one', title: 'Local', syncStatus: 'pending' }],
            })
            .mockResolvedValueOnce({
                source: 'local',
                items: [{ id: 'one', title: 'Remote', syncStatus: 'failed', pendingFields: ['title'] }],
            });
        const events: string[] = [];
        const captured: { items?: TestItem[] } = {};
        let collection: ScopedCollection<TestItem> | undefined;
        const harness = createHarness({
            read,
            onRefreshApplied: () => {
                events.push('applied');
                captured.items = collection?.items();
            },
        });
        collection = harness.collection;
        TestBed.tick();
        await vi.waitFor(() => expect(collection.loading()).toBe(false));

        harness.syncVersion.set(1);
        TestBed.tick();
        await vi.waitFor(() => expect(collection.items()[0].syncStatus).toBe('failed'));

        expect(collection.items()).toEqual([{
            id: 'one',
            title: 'Local',
            syncStatus: 'failed',
            pendingFields: ['title'],
        }]);
        expect(events).toEqual(['applied']);
        expect(captured.items?.[0].syncStatus).toBe('failed');
    });

    it('ignores a syncVersion read failure and keeps the visible items', async () => {
        const read = vi.fn()
            .mockResolvedValueOnce({
                source: 'personal',
                items: [{ id: 'one', title: 'Keep me', syncStatus: 'pending' }],
            })
            .mockRejectedValueOnce(new Error('offline'));
        const onRefreshApplied = vi.fn();
        const harness = createHarness({ read, onRefreshApplied });
        TestBed.tick();
        await vi.waitFor(() => expect(harness.collection.loading()).toBe(false));

        harness.syncVersion.set(1);
        TestBed.tick();
        await settle();

        expect(harness.collection.items()).toEqual([{ id: 'one', title: 'Keep me', syncStatus: 'pending' }]);
        expect(harness.collection.error()).toBeNull();
        expect(onRefreshApplied).not.toHaveBeenCalled();
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('silently reloads on refreshVersion changes, clears the error, and runs onRefreshApplied', async () => {
        const read = vi.fn()
            .mockRejectedValueOnce(new ScopedDataError('needs-connection'))
            .mockResolvedValueOnce({ source: 'local', items: [{ id: 'fresh', title: 'Fresh' }] });
        const events: string[] = [];
        const harness = createHarness({ read, onRefreshApplied: () => events.push('applied') });
        TestBed.tick();
        await vi.waitFor(() => expect(harness.collection.error()).toBe('Could not connect to Household data.'));
        expect(harness.collection.loading()).toBe(false);

        harness.refreshVersion.set(1);
        TestBed.tick();
        await vi.waitFor(() => expect(harness.collection.items()).toEqual([{ id: 'fresh', title: 'Fresh' }]));

        expect(harness.collection.error()).toBeNull();
        expect(harness.collection.loading()).toBe(false);
        expect(events).toEqual(['applied']);
    });

    it('keeps visible items when a silent refresh fails while not loading', async () => {
        const read = vi.fn()
            .mockResolvedValueOnce({ source: 'personal', items: [{ id: 'keep', title: 'Keep' }] })
            .mockRejectedValueOnce(new Error('offline'));
        const harness = createHarness({ read });
        TestBed.tick();
        await vi.waitFor(() => expect(harness.collection.loading()).toBe(false));

        harness.refreshVersion.set(1);
        TestBed.tick();
        await settle();

        expect(harness.collection.items()).toEqual([{ id: 'keep', title: 'Keep' }]);
        expect(harness.collection.error()).toBeNull();
        expect(harness.collection.loading()).toBe(false);
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('re-runs the visible load when a silent refresh fails while the first read is pending', async () => {
        const initial = deferred<ScopedReadResult<TestItem>>();
        const reloaded = deferred<ScopedReadResult<TestItem>>();
        const read = vi.fn()
            .mockReturnValueOnce(initial.promise)
            .mockRejectedValueOnce(new Error('offline'))
            .mockReturnValueOnce(reloaded.promise);
        const harness = createHarness({ read });
        TestBed.tick();
        expect(read).toHaveBeenCalledTimes(1);

        harness.refreshVersion.set(1);
        TestBed.tick();
        await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
        expect(harness.collection.loading()).toBe(true);

        reloaded.resolve({ source: 'local', items: [{ id: 'reloaded', title: 'Reloaded' }] });
        await vi.waitFor(() => expect(harness.collection.items())
            .toEqual([{ id: 'reloaded', title: 'Reloaded' }]));
        expect(harness.collection.loading()).toBe(false);
    });

    it('runs onContextEnter before a context load starts', async () => {
        const events: string[] = [];
        const read = vi.fn(async () => {
            events.push('read');
            return { source: 'personal' as const, items: [] };
        });
        const harness = createHarness({ read, onContextEnter: () => events.push('enter') });

        TestBed.tick();
        await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
        expect(events).toEqual(['enter', 'read']);

        harness.activeContext.set({ kind: 'household', id: 'household-1', name: 'Family' });
        TestBed.tick();
        await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
        expect(events).toEqual(['enter', 'read', 'enter', 'read']);
    });

    it('reports loading to startup loading until the first settle is latched', async () => {
        const first = deferred<ScopedReadResult<TestItem>>();
        const second = deferred<ScopedReadResult<TestItem>>();
        const read = vi.fn()
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);
        const harness = createHarness({ read });
        TestBed.tick();
        expect(harness.startupLoading.loading()).toBe(true);

        first.resolve({ source: 'personal', items: [] });
        await vi.waitFor(() => expect(harness.collection.loading()).toBe(false));
        expect(harness.startupLoading.loading()).toBe(false);

        harness.activeContext.set({ kind: 'household', id: 'household-1', name: 'Family' });
        TestBed.tick();
        expect(harness.collection.loading()).toBe(true);
        expect(harness.startupLoading.loading()).toBe(false);

        second.resolve({ source: 'local', items: [] });
        await vi.waitFor(() => expect(harness.collection.loading()).toBe(false));
    });
});
