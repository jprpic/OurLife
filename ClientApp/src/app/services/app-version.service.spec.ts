import '@angular/compiler';

import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_VERSION_LOADER, AppVersionService } from './app-version.service';
import type { AppVersionLoader } from './app-version.service';

describe('AppVersionService', () => {
    let loader: ReturnType<typeof vi.fn<AppVersionLoader>>;

    beforeEach(() => {
        loader = vi.fn(async () => null);
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [{ provide: APP_VERSION_LOADER, useValue: loader }],
        });
    });

    it('exposes the loaded version', async () => {
        loader.mockResolvedValueOnce({ version: '1.0.0' });
        const service = TestBed.inject(AppVersionService);

        await vi.waitFor(() => {
            expect(service.info()).toEqual({ version: '1.0.0' });
        });
    });

    it('keeps the stamp empty when loading fails', async () => {
        loader.mockRejectedValueOnce(new Error('offline'));
        const service = TestBed.inject(AppVersionService);

        await vi.waitFor(() => {
            expect(loader).toHaveBeenCalled();
        });
        expect(service.info()).toBeNull();
    });
});
