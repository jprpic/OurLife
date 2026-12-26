import 'zone.js';
import 'zone.js/testing';

import { TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { beforeAll } from 'vitest';

beforeAll(() => {
    if (!globalThis.crypto.subtle) {
        Object.defineProperty(globalThis.crypto, 'subtle', {
            configurable: true,
            value: {
                digest: async () => new Uint8Array(32).buffer,
            },
        });
    }
    TestBed.initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
});
