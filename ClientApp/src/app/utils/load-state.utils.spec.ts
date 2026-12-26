import { describe, expect, it, vi } from 'vitest';

import { LoadState } from './load-state.utils';

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

describe('LoadState', () => {
    it('shows loading while a visible read is pending and applies a successful result', async () => {
        const state = new LoadState(() => 'personal');
        const pending = deferred<string>();
        const apply = vi.fn();
        const fail = vi.fn();

        expect(state.loading()).toBe(true);
        const done = state.load(() => pending.promise, { apply, fail });
        expect(state.loading()).toBe(true);

        pending.resolve('fresh');
        await done;

        expect(apply).toHaveBeenCalledWith('fresh');
        expect(fail).not.toHaveBeenCalled();
        expect(state.loading()).toBe(false);
    });

    it('reports a failed read and clears loading when it is still current', async () => {
        const state = new LoadState(() => 'personal', false);
        const pending = deferred<string>();
        const error = new Error('offline');
        const apply = vi.fn();
        const fail = vi.fn();

        const done = state.load(() => pending.promise, { apply, fail });
        expect(state.loading()).toBe(true);
        pending.reject(error);
        await done;

        expect(apply).not.toHaveBeenCalled();
        expect(fail).toHaveBeenCalledWith(error);
        expect(state.loading()).toBe(false);
    });

    it('discards a superseded read that succeeds without clearing loading', async () => {
        const state = new LoadState(() => 'personal');
        const first = deferred<string>();
        const second = deferred<string>();
        const firstApply = vi.fn();
        const secondApply = vi.fn();

        const firstDone = state.load(() => first.promise, { apply: firstApply });
        const secondDone = state.load(() => second.promise, { apply: secondApply });
        first.resolve('stale');
        await firstDone;

        expect(firstApply).not.toHaveBeenCalled();
        expect(state.loading()).toBe(true);

        second.resolve('fresh');
        await secondDone;

        expect(firstApply).not.toHaveBeenCalled();
        expect(secondApply).toHaveBeenCalledWith('fresh');
        expect(state.loading()).toBe(false);
    });

    it('discards a superseded read that fails without clearing loading', async () => {
        const state = new LoadState(() => 'personal');
        const first = deferred<string>();
        const second = deferred<string>();
        const firstFail = vi.fn();
        const secondFail = vi.fn();

        const firstDone = state.load(() => first.promise, { apply: vi.fn(), fail: firstFail });
        const secondDone = state.load(() => second.promise, { apply: vi.fn(), fail: secondFail });
        first.reject(new Error('stale failure'));
        await firstDone;

        expect(firstFail).not.toHaveBeenCalled();
        expect(state.loading()).toBe(true);

        const freshError = new Error('fresh failure');
        second.reject(freshError);
        await secondDone;

        expect(firstFail).not.toHaveBeenCalled();
        expect(secondFail).toHaveBeenCalledWith(freshError);
        expect(state.loading()).toBe(false);
    });

    it('discards a read whose active context changed', async () => {
        let contextKey = 'personal';
        const state = new LoadState(() => contextKey);
        const pending = deferred<string>();
        const apply = vi.fn();

        const done = state.load(() => pending.promise, { apply });
        contextKey = 'household:one';
        pending.resolve('old context');
        await done;

        expect(apply).not.toHaveBeenCalled();
        expect(state.loading()).toBe(true);
    });

    it('discards an in-flight read after a local write invalidates it', async () => {
        const state = new LoadState(() => 'personal', false);
        const pending = deferred<string>();
        const apply = vi.fn();
        const fail = vi.fn();

        const done = state.load(() => pending.promise, { apply, fail });
        state.invalidate();
        state.loading.set(false);
        pending.resolve('stale');
        await done;

        expect(apply).not.toHaveBeenCalled();
        expect(fail).not.toHaveBeenCalled();
        expect(state.loading()).toBe(false);
    });

    it('leaves loading untouched when starting a silent read and clears it on success', async () => {
        const state = new LoadState(() => 'personal', false);
        const pending = deferred<string>();
        const apply = vi.fn();

        const done = state.loadSilently(() => pending.promise, { apply });
        expect(state.loading()).toBe(false);

        pending.resolve('fresh');
        await done;

        expect(apply).toHaveBeenCalledWith('fresh');
        expect(state.loading()).toBe(false);
    });

    it('settles a pending loading state when a silent read succeeds', async () => {
        const state = new LoadState(() => 'personal', true);
        const pending = deferred<string>();
        const apply = vi.fn();

        const done = state.loadSilently(() => pending.promise, { apply });
        expect(state.loading()).toBe(true);

        pending.resolve('fresh');
        await done;

        expect(apply).toHaveBeenCalledWith('fresh');
        expect(state.loading()).toBe(false);
    });

    it('does not clear a pending loading state when a silent read fails', async () => {
        const state = new LoadState(() => 'personal', true);
        const pending = deferred<string>();
        const error = new Error('offline');
        const fail = vi.fn();

        const done = state.loadSilently(() => pending.promise, { apply: vi.fn(), fail });
        pending.reject(error);
        await done;

        expect(fail).toHaveBeenCalledWith(error);
        expect(state.loading()).toBe(true);
    });

    it('honours an extra stillCurrent guard', async () => {
        let stillCurrent = true;
        const state = new LoadState(() => 'personal');
        const pending = deferred<string>();
        const apply = vi.fn();
        const fail = vi.fn();

        const done = state.load(() => pending.promise, { apply, fail }, () => stillCurrent);
        stillCurrent = false;
        pending.resolve('stale');
        await done;

        expect(apply).not.toHaveBeenCalled();
        expect(fail).not.toHaveBeenCalled();
        expect(state.loading()).toBe(true);
    });

    it('hands the read an isCurrent guard for follow-up work', async () => {
        const state = new LoadState(() => 'personal');
        const first = deferred<string>();
        const guards: boolean[] = [];
        const apply = vi.fn();

        const done = state.load(async (isCurrent) => {
            const value = await first.promise;
            guards.push(isCurrent());
            return value;
        }, { apply });
        void state.loadSilently(() => Promise.resolve('newer'), { apply: vi.fn() });
        first.resolve('stale');
        await done;

        expect(guards).toEqual([false]);
        expect(apply).not.toHaveBeenCalled();
    });

    it('settles a started read with complete and fail only while current', () => {
        const state = new LoadState(() => 'personal', false);
        const success = state.start();
        expect(state.loading()).toBe(true);
        expect(success.isCurrent()).toBe(true);
        expect(success.complete()).toBe(true);
        expect(state.loading()).toBe(false);

        const failure = state.start();
        expect(state.loading()).toBe(true);
        expect(failure.fail()).toBe(true);
        expect(state.loading()).toBe(false);
    });

    it('applies the superseded-read rule to started reads', () => {
        const state = new LoadState(() => 'personal');
        const first = state.start();
        const second = state.start();

        expect(first.isCurrent()).toBe(false);
        expect(first.complete()).toBe(false);
        expect(state.loading()).toBe(true);

        expect(second.complete()).toBe(true);
        expect(state.loading()).toBe(false);
    });

    it('keeps loading when a silent started read fails and honours extra guards', () => {
        let stillCurrent = true;
        const state = new LoadState(() => 'personal', true);
        const attempt = state.startSilent(() => stillCurrent);

        expect(attempt.fail()).toBe(true);
        expect(state.loading()).toBe(true);

        stillCurrent = false;
        expect(attempt.complete()).toBe(false);
        expect(state.loading()).toBe(true);
    });
});
