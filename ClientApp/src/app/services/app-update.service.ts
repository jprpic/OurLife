import { inject, Injectable, InjectionToken } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';

/**
 * Performs the document reload. Replaced in tests so no real navigation happens.
 */
export const APP_RELOAD = new InjectionToken<() => void>('APP_RELOAD', {
    providedIn: 'root',
    factory: () => () => window.location.reload(),
});

/**
 * Reloads the app, activating a downloaded service-worker update first when one is waiting.
 *
 * The update check is best effort: without a service worker, while offline, or when the check
 * fails, the reload still runs against the already-cached app shell.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdateService {
    private readonly swUpdate = inject(SwUpdate, { optional: true });
    private readonly reload = inject(APP_RELOAD);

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

        this.reload();
    }
}
