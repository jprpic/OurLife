import { Injectable, signal } from '@angular/core';

/** Upper bound for covering the routed page's first read with the startup surface. */
export const STARTUP_LOADING_TIMEOUT_MS = 10_000;

/**
 * Coordinates the startup splash with the first routed page read so startup shows a
 * single loading surface. The splash stays visible until the first active page reports
 * that its initial read has settled; only that first settle is honored, so later
 * context switches and navigations keep their own page loading states.
 */
@Injectable({ providedIn: 'root' })
export class StartupLoadingService {
    private readonly pending = signal(true);
    private settled = false;

    /** True while the startup surface should keep covering the shell. */
    readonly loading = this.pending.asReadonly();

    /** Pages report whether their initial read is still pending. */
    report(loading: boolean): void {
        if (this.settled) return;
        this.pending.set(loading);
        if (!loading) this.settled = true;
    }

    /** Stops covering the shell once the first read settled or the cover timed out. */
    reveal(): void {
        this.settled = true;
        this.pending.set(false);
    }
}
