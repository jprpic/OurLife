import { describe, expect, it } from 'vitest';

import { describeAppVersion, parseAppVersion } from './app-version.utils';

describe('parseAppVersion', () => {
    it('keeps a semantic version and trims whitespace', () => {
        expect(parseAppVersion({ version: ' 1.2.3 ' })).toEqual({ version: '1.2.3' });
        expect(parseAppVersion({ version: '1.2.3-beta.1' })).toEqual({ version: '1.2.3-beta.1' });
    });

    it('rejects missing, non-string, or non-semantic versions', () => {
        expect(parseAppVersion({ version: '1.2' })).toBeNull();
        expect(parseAppVersion({ version: 'd27d194' })).toBeNull();
        expect(parseAppVersion({ version: 7 })).toBeNull();
        expect(parseAppVersion({})).toBeNull();
        expect(parseAppVersion(null)).toBeNull();
        expect(parseAppVersion([])).toBeNull();
    });
});

describe('describeAppVersion', () => {
    it('formats the version as a compact label', () => {
        expect(describeAppVersion({ version: '1.0.0' })).toBe('v1.0.0');
    });

    it('hides the label when no version is available', () => {
        expect(describeAppVersion(null)).toBe('');
    });
});
