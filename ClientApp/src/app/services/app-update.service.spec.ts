import { TestBed } from '@angular/core/testing';
import { SwUpdate } from '@angular/service-worker';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_RELOAD, AppUpdateService } from './app-update.service';

describe('AppUpdateService', () => {
    let reload: ReturnType<typeof vi.fn<() => void>>;
    let swUpdate: {
        isEnabled: boolean;
        checkForUpdate: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
        activateUpdate: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
    };

    beforeEach(() => {
        TestBed.resetTestingModule();
        reload = vi.fn();
        swUpdate = {
            isEnabled: true,
            checkForUpdate: vi.fn(async () => false),
            activateUpdate: vi.fn(async () => true),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: SwUpdate, useValue: swUpdate },
                { provide: APP_RELOAD, useValue: reload },
            ],
        });
    });

    it('reloads the app shell when no update is waiting', async () => {
        const service = TestBed.inject(AppUpdateService);

        await service.reloadApp();

        expect(swUpdate.checkForUpdate).toHaveBeenCalledOnce();
        expect(swUpdate.activateUpdate).not.toHaveBeenCalled();
        expect(reload).toHaveBeenCalledOnce();
    });

    it('activates a waiting update before reloading', async () => {
        swUpdate.checkForUpdate.mockResolvedValue(true);
        const service = TestBed.inject(AppUpdateService);

        await service.reloadApp();

        expect(swUpdate.activateUpdate).toHaveBeenCalledOnce();
        expect(swUpdate.activateUpdate.mock.invocationCallOrder[0])
            .toBeLessThan(reload.mock.invocationCallOrder[0]);
    });

    it('reloads without a service worker', async () => {
        TestBed.overrideProvider(SwUpdate, { useValue: null });
        const service = TestBed.inject(AppUpdateService);

        await service.reloadApp();

        expect(swUpdate.checkForUpdate).not.toHaveBeenCalled();
        expect(reload).toHaveBeenCalledOnce();
    });

    it('skips the update check when the service worker is disabled', async () => {
        swUpdate.isEnabled = false;
        const service = TestBed.inject(AppUpdateService);

        await service.reloadApp();

        expect(swUpdate.checkForUpdate).not.toHaveBeenCalled();
        expect(reload).toHaveBeenCalledOnce();
    });

    it('reloads even when checking for an update fails', async () => {
        swUpdate.checkForUpdate.mockRejectedValue(new Error('offline'));
        const service = TestBed.inject(AppUpdateService);

        await service.reloadApp();

        expect(swUpdate.activateUpdate).not.toHaveBeenCalled();
        expect(reload).toHaveBeenCalledOnce();
    });

    it('reloads even when activating the update fails', async () => {
        swUpdate.checkForUpdate.mockResolvedValue(true);
        swUpdate.activateUpdate.mockRejectedValue(new Error('no version ready'));
        const service = TestBed.inject(AppUpdateService);

        await service.reloadApp();

        expect(reload).toHaveBeenCalledOnce();
    });
});
