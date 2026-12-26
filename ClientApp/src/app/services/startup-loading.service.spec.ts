import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { StartupLoadingService } from './startup-loading.service';

describe('StartupLoadingService', () => {
    afterEach(() => {
        TestBed.resetTestingModule();
    });

    it('stops covering once the first read settles and ignores later reads', () => {
        const service = TestBed.inject(StartupLoadingService);
        expect(service.loading()).toBe(true);

        service.report(true);
        expect(service.loading()).toBe(true);

        service.report(false);
        expect(service.loading()).toBe(false);

        // A later context switch reports loading again; startup must not cover it.
        service.report(true);
        expect(service.loading()).toBe(false);
    });

    it('reveals the shell and ignores later reports', () => {
        const service = TestBed.inject(StartupLoadingService);
        service.reveal();
        expect(service.loading()).toBe(false);

        service.report(true);
        expect(service.loading()).toBe(false);
    });
});
