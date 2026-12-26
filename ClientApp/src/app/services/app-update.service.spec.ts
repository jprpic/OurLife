import { TestBed } from '@angular/core/testing';
import { SwUpdate, UnrecoverableStateEvent, VersionEvent, VersionReadyEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_RELOAD, AppUpdateService } from './app-update.service';

describe('AppUpdateService', () => {
    let reload: ReturnType<typeof vi.fn<() => void>>;
    let versionUpdates: Subject<VersionEvent>;
    let unrecoverable: Subject<UnrecoverableStateEvent>;
    let swUpdate: {
        isEnabled: boolean;
        checkForUpdate: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
        activateUpdate: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
        versionUpdates: Subject<VersionEvent>;
        unrecoverable: Subject<UnrecoverableStateEvent>;
    };

    function versionReadyEvent(): VersionReadyEvent {
        return {
            type: 'VERSION_READY',
            currentVersion: { hash: 'old' },
            latestVersion: { hash: 'new' },
        };
    }

    function setVisibility(state: DocumentVisibilityState): void {
        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => state,
        });
    }

    async function settle(): Promise<void> {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    /**
     * Creates the service and lets the startup check settle, then clears the startup
     * calls so each test can assert on its own trigger in isolation.
     */
    async function createService(): Promise<AppUpdateService> {
        const service = TestBed.inject(AppUpdateService);
        await settle();
        swUpdate.checkForUpdate.mockClear();
        swUpdate.activateUpdate.mockClear();
        reload.mockClear();
        return service;
    }

    beforeEach(() => {
        TestBed.resetTestingModule();
        reload = vi.fn();
        versionUpdates = new Subject<VersionEvent>();
        unrecoverable = new Subject<UnrecoverableStateEvent>();
        swUpdate = {
            isEnabled: true,
            checkForUpdate: vi.fn(async () => false),
            activateUpdate: vi.fn(async () => true),
            versionUpdates,
            unrecoverable,
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: SwUpdate, useValue: swUpdate },
                { provide: APP_RELOAD, useValue: reload },
            ],
        });
    });

    afterEach(() => {
        delete (document as unknown as Record<string, unknown>)['visibilityState'];
    });

    describe('automatic updates on launch and resume', () => {
        it('checks for an update when the app starts', () => {
            TestBed.inject(AppUpdateService);

            expect(swUpdate.checkForUpdate).toHaveBeenCalledOnce();
        });

        it('activates and reloads when the startup check finds a ready update', async () => {
            swUpdate.checkForUpdate.mockResolvedValue(true);

            TestBed.inject(AppUpdateService);

            await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
            expect(swUpdate.activateUpdate).toHaveBeenCalledOnce();
            expect(swUpdate.activateUpdate.mock.invocationCallOrder[0])
                .toBeLessThan(reload.mock.invocationCallOrder[0]);
        });

        it('checks for an update when the app returns to the foreground', async () => {
            await createService();

            setVisibility('hidden');
            document.dispatchEvent(new Event('visibilitychange'));
            await settle();
            expect(swUpdate.checkForUpdate).not.toHaveBeenCalled();

            setVisibility('visible');
            document.dispatchEvent(new Event('visibilitychange'));

            expect(swUpdate.checkForUpdate).toHaveBeenCalledOnce();
        });

        it('activates and reloads when a resumed check finds a ready update', async () => {
            await createService();
            swUpdate.checkForUpdate.mockResolvedValue(true);

            setVisibility('visible');
            document.dispatchEvent(new Event('visibilitychange'));

            await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
            expect(swUpdate.activateUpdate).toHaveBeenCalledOnce();
            expect(swUpdate.activateUpdate.mock.invocationCallOrder[0])
                .toBeLessThan(reload.mock.invocationCallOrder[0]);
        });

        it('activates and reloads when a version becomes ready', async () => {
            await createService();

            versionUpdates.next(versionReadyEvent());

            await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
            expect(swUpdate.activateUpdate).toHaveBeenCalledOnce();
            expect(swUpdate.activateUpdate.mock.invocationCallOrder[0])
                .toBeLessThan(reload.mock.invocationCallOrder[0]);
        });

        it('ignores version events that are not ready', async () => {
            await createService();

            versionUpdates.next({
                type: 'NO_NEW_VERSION_DETECTED',
                version: { hash: 'old' },
            });
            versionUpdates.next({
                type: 'VERSION_INSTALLATION_FAILED',
                version: { hash: 'new' },
                error: 'offline',
            });
            await settle();

            expect(swUpdate.activateUpdate).not.toHaveBeenCalled();
            expect(reload).not.toHaveBeenCalled();
        });

        it('does not reload when activation reports no ready update', async () => {
            await createService();
            swUpdate.activateUpdate.mockResolvedValue(false);

            versionUpdates.next(versionReadyEvent());
            await settle();

            expect(swUpdate.activateUpdate).toHaveBeenCalledOnce();
            expect(reload).not.toHaveBeenCalled();
        });

        it('reloads the app when the service worker reports an unrecoverable state', async () => {
            await createService();

            unrecoverable.next({ type: 'UNRECOVERABLE_STATE', reason: 'corrupted cache' });

            expect(reload).toHaveBeenCalledOnce();
        });

        it('reloads only once when update events overlap', async () => {
            await createService();

            versionUpdates.next(versionReadyEvent());
            versionUpdates.next(versionReadyEvent());
            unrecoverable.next({ type: 'UNRECOVERABLE_STATE', reason: 'corrupted cache' });
            await settle();

            expect(swUpdate.activateUpdate).toHaveBeenCalledOnce();
            expect(reload).toHaveBeenCalledOnce();
        });

        it('activates once when the startup check and a version-ready event overlap', async () => {
            let resolveCheck!: (value: boolean) => void;
            swUpdate.checkForUpdate.mockReturnValue(new Promise<boolean>((resolve) => {
                resolveCheck = resolve;
            }));
            TestBed.inject(AppUpdateService);

            versionUpdates.next(versionReadyEvent());
            resolveCheck(true);
            await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
            await settle();

            expect(swUpdate.activateUpdate).toHaveBeenCalledOnce();
            expect(reload).toHaveBeenCalledOnce();
        });

        it('contains a failed update check without reloading', async () => {
            swUpdate.checkForUpdate.mockRejectedValue(new Error('offline'));

            TestBed.inject(AppUpdateService);
            await settle();

            expect(swUpdate.activateUpdate).not.toHaveBeenCalled();
            expect(reload).not.toHaveBeenCalled();
        });

        it('contains a failed activation and never starts a reload loop', async () => {
            await createService();
            swUpdate.activateUpdate.mockRejectedValue(new Error('activation failed'));

            versionUpdates.next(versionReadyEvent());
            await settle();
            versionUpdates.next(versionReadyEvent());
            await settle();

            expect(swUpdate.activateUpdate).toHaveBeenCalledTimes(2);
            expect(reload).not.toHaveBeenCalled();
        });

        it('contains a failed resumed update check without reloading', async () => {
            await createService();
            swUpdate.checkForUpdate.mockRejectedValue(new Error('offline'));

            setVisibility('visible');
            document.dispatchEvent(new Event('visibilitychange'));
            await settle();

            expect(reload).not.toHaveBeenCalled();
        });

        it('does no update work when the service worker is disabled', async () => {
            swUpdate.isEnabled = false;

            TestBed.inject(AppUpdateService);
            setVisibility('visible');
            document.dispatchEvent(new Event('visibilitychange'));
            await settle();

            expect(swUpdate.checkForUpdate).not.toHaveBeenCalled();
            expect(versionUpdates.observed).toBe(false);
            expect(unrecoverable.observed).toBe(false);
            expect(reload).not.toHaveBeenCalled();
        });

        it('does nothing and never throws without a service worker', async () => {
            TestBed.overrideProvider(SwUpdate, { useValue: null });

            expect(() => TestBed.inject(AppUpdateService)).not.toThrow();
            setVisibility('visible');
            expect(() => document.dispatchEvent(new Event('visibilitychange'))).not.toThrow();
            await settle();

            expect(reload).not.toHaveBeenCalled();
        });
    });

    describe('manual reload', () => {
        it('reloads the app shell when no update is waiting', async () => {
            const service = await createService();

            await service.reloadApp();

            expect(swUpdate.checkForUpdate).toHaveBeenCalledOnce();
            expect(swUpdate.activateUpdate).not.toHaveBeenCalled();
            expect(reload).toHaveBeenCalledOnce();
        });

        it('activates a waiting update before reloading', async () => {
            const service = await createService();
            swUpdate.checkForUpdate.mockResolvedValue(true);

            await service.reloadApp();

            expect(swUpdate.activateUpdate).toHaveBeenCalledOnce();
            expect(swUpdate.activateUpdate.mock.invocationCallOrder[0])
                .toBeLessThan(reload.mock.invocationCallOrder[0]);
        });

        it('reloads without a service worker', async () => {
            TestBed.overrideProvider(SwUpdate, { useValue: null });
            const service = await createService();

            await service.reloadApp();

            expect(swUpdate.checkForUpdate).not.toHaveBeenCalled();
            expect(reload).toHaveBeenCalledOnce();
        });

        it('skips the update check when the service worker is disabled', async () => {
            swUpdate.isEnabled = false;
            const service = await createService();

            await service.reloadApp();

            expect(swUpdate.checkForUpdate).not.toHaveBeenCalled();
            expect(reload).toHaveBeenCalledOnce();
        });

        it('reloads even when checking for an update fails', async () => {
            const service = await createService();
            swUpdate.checkForUpdate.mockRejectedValue(new Error('offline'));

            await service.reloadApp();

            expect(swUpdate.activateUpdate).not.toHaveBeenCalled();
            expect(reload).toHaveBeenCalledOnce();
        });

        it('reloads even when activating the update fails', async () => {
            const service = await createService();
            swUpdate.checkForUpdate.mockResolvedValue(true);
            swUpdate.activateUpdate.mockRejectedValue(new Error('no version ready'));

            await service.reloadApp();

            expect(reload).toHaveBeenCalledOnce();
        });
    });
});
