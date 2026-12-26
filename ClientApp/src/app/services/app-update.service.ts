import { DestroyRef, inject, Injectable, InjectionToken } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate } from '@angular/service-worker';

/**
 * Performs the document reload. Replaced in tests so no real navigation happens.
 */
export const APP_RELOAD = new InjectionToken<() => void>('APP_RELOAD', {
    providedIn: 'root',
    factory: () => () => window.location.reload(),
});

/**
 * Keeps the app on the latest deployed version and reloads the document on demand.
 *
 * While the service worker is enabled, the service checks for an update when the app
 * starts and whenever it returns to the foreground. A ready update is activated and the
 * document reloaded immediately, so the next screen is the new version. An unrecoverable
 * worker state also reloads. All update work is best effort: failures are contained, and
 * a page reload is requested at most once per page lifetime to avoid reload loops.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdateService {
    private readonly swUpdate = inject(SwUpdate, { optional: true });
    private readonly reload = inject(APP_RELOAD);
    private readonly destroyRef = inject(DestroyRef);
    private activating = false;
    private reloadRequested = false;

    constructor() {
        if (!this.swUpdate?.isEnabled) return;

        this.swUpdate.versionUpdates
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((event) => {
                if (event.type === 'VERSION_READY') void this.applyReadyUpdate();
            });
        this.swUpdate.unrecoverable
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => this.requestReload());

        const onVisibilityChange = (): void => {
            if (document.visibilityState === 'visible') void this.checkForUpdate();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        this.destroyRef.onDestroy(() => {
            document.removeEventListener('visibilitychange', onVisibilityChange);
        });

        void this.checkForUpdate();
    }

    /**
     * Reloads the app, activating a downloaded service-worker update first when one is waiting.
     *
     * The update check is best effort: without a service worker, while offline, or when the check
     * fails, the reload still runs against the already-cached app shell.
     */
    async reloadApp(): Promise<void> {
        if (this.swUpdate?.isEnabled) {
            try {
                if (await this.swUpdate.checkForUpdate()) {
                    await this.swUpdate.activateUpdate();
                }
            } catch {
                // A failed update check must not block the reload.
            }
        }

        this.requestReload();
    }

    private async checkForUpdate(): Promise<void> {
        const swUpdate = this.swUpdate;
        if (!swUpdate?.isEnabled) return;

        try {
            // checkForUpdate resolves true only once the new version is downloaded and ready.
            if (await swUpdate.checkForUpdate()) {
                await this.applyReadyUpdate();
            }
        } catch {
            // Offline or unsupported checks are contained; a later launch or resume retries.
        }
    }

    private async applyReadyUpdate(): Promise<void> {
        const swUpdate = this.swUpdate;
        if (!swUpdate?.isEnabled || this.activating || this.reloadRequested) return;

        this.activating = true;
        try {
            if (await swUpdate.activateUpdate()) {
                this.requestReload();
            }
        } catch {
            // Stay on the current version; a later launch or resume can retry.
        } finally {
            this.activating = false;
        }
    }

    private requestReload(): void {
        if (this.reloadRequested) return;
        this.reloadRequested = true;
        this.reload();
    }
}
