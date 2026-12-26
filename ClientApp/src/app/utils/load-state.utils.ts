import { signal, WritableSignal } from '@angular/core';

export interface LoadHandlers<T> {
    /** Applies a read result that is still the latest for the active context. */
    apply(value: T): void;
    /** Handles a failure that is still the latest for the active context. */
    fail?(error: unknown): void;
}

/** Guard for one started read; `complete()`/`fail()` settle loading only while current. */
export interface LoadAttempt {
    /** True while this read is the latest for the active context and extra guards pass. */
    isCurrent(): boolean;
    /** Settles a successful read: clears loading and returns true when it is current. */
    complete(): boolean;
    /** Settles a failed read: clears loading when visible and returns true when it is current. */
    fail(): boolean;
}

interface ReadToken {
    readonly contextKey: string;
    readonly revision: number;
}

/**
 * Latest-read-wins guard shared by routed pages for their initial reads, silent
 * refreshes, and local-write invalidation.
 *
 * A read applies only while it is the newest read started for the active context
 * (and still passes any extra `stillCurrent` guard). A superseded read never
 * touches the loading signal, so an older success or failure cannot clear or
 * flash the loading state of a newer read. `loading` is writable so a local
 * write that invalidates an in-flight read can resolve loading itself.
 *
 * Pages with a single read use `load`/`loadSilently`. A read that spans several
 * awaits (such as loading a todo and then its steps) uses `start`/`startSilent`
 * with `complete()` between awaits so it keeps its original microtask timing.
 */
export class LoadState {
    readonly loading: WritableSignal<boolean>;
    private revision = 0;

    constructor(
        private readonly currentContextKey: () => string,
        initiallyLoading = true,
    ) {
        this.loading = signal(initiallyLoading);
    }

    /** Starts a visible read: loading is shown until the latest read settles. */
    start(stillCurrent?: () => boolean): LoadAttempt {
        const token = this.begin();
        this.loading.set(true);
        return this.attempt(token, true, stillCurrent);
    }

    /** Starts a silent read: never raises loading and leaves it untouched on failure. */
    startSilent(stillCurrent?: () => boolean): LoadAttempt {
        return this.attempt(this.begin(), false, stillCurrent);
    }

    /** Runs a visible read: loading is shown until the latest read settles. */
    load<T>(
        read: (isCurrent: () => boolean) => Promise<T>,
        handlers: LoadHandlers<T>,
        stillCurrent?: () => boolean,
    ): Promise<void> {
        return this.run(this.start(stillCurrent), read, handlers);
    }

    /**
     * Runs a silent read: loading is never raised, and settles only on success.
     * A failure is reported only while the read is still current, so the caller
     * can recover a still-pending first load.
     */
    loadSilently<T>(
        read: (isCurrent: () => boolean) => Promise<T>,
        handlers: LoadHandlers<T>,
        stillCurrent?: () => boolean,
    ): Promise<void> {
        return this.run(this.startSilent(stillCurrent), read, handlers);
    }

    /** Invalidates in-flight reads after a local write has already updated the view. */
    invalidate(): void {
        this.revision++;
    }

    private begin(): ReadToken {
        return { contextKey: this.currentContextKey(), revision: ++this.revision };
    }

    private attempt(
        token: ReadToken,
        clearLoadingOnFailure: boolean,
        stillCurrent?: () => boolean,
    ): LoadAttempt {
        const isCurrent = (): boolean =>
            token.revision === this.revision
            && token.contextKey === this.currentContextKey()
            && (stillCurrent?.() ?? true);

        return {
            isCurrent,
            complete: () => {
                if (!isCurrent()) return false;
                this.loading.set(false);
                return true;
            },
            fail: () => {
                if (!isCurrent()) return false;
                if (clearLoadingOnFailure) this.loading.set(false);
                return true;
            },
        };
    }

    private run<T>(
        attempt: LoadAttempt,
        read: (isCurrent: () => boolean) => Promise<T>,
        handlers: LoadHandlers<T>,
    ): Promise<void> {
        let pending: Promise<T>;
        try {
            pending = Promise.resolve(read(() => attempt.isCurrent()));
        } catch (error) {
            pending = Promise.reject(error);
        }

        return pending.then(
            (value) => {
                if (attempt.complete()) handlers.apply(value);
            },
            (error: unknown) => {
                if (attempt.fail()) handlers.fail?.(error);
            },
        );
    }
}
