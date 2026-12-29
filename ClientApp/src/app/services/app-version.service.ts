import { Injectable, InjectionToken, inject, signal } from '@angular/core';

import { parseAppVersion } from '../utils/app-version.utils';
import type { AppVersionInfo } from '../utils/app-version.utils';

/** Reads the version stamp emitted next to the app shell. Replaced in tests. */
export type AppVersionLoader = () => Promise<AppVersionInfo | null>;

export const APP_VERSION_LOADER = new InjectionToken<AppVersionLoader>('APP_VERSION_LOADER', {
    providedIn: 'root',
    factory: () => async () => {
        if (typeof fetch !== 'function') return null;
        const response = await fetch(new URL('version.json', document.baseURI), { cache: 'no-store' });
        if (!response.ok) return null;
        return parseAppVersion(await response.json());
    },
});

/**
 * Loads the app version written by scripts/write-version.mjs (`public/version.json`, from
 * package.json) so the menu can show which version is running. The service worker caches the
 * file with the app shell, so the label matches the running build and still works offline.
 * Failures stay quiet: without a readable version the label is simply hidden.
 */
@Injectable({ providedIn: 'root' })
export class AppVersionService {
    private readonly load = inject(APP_VERSION_LOADER);
    readonly info = signal<AppVersionInfo | null>(null);

    constructor() {
        void this.refresh();
    }

    async refresh(): Promise<void> {
        try {
            this.info.set(await this.load());
        } catch {
            // A missing or unreadable stamp leaves the label hidden.
        }
    }
}
