import { describe, expect, it } from 'vitest';

import { buildOAuthRedirectUrl } from './auth.service';

describe('buildOAuthRedirectUrl', () => {
    it('keeps the production app base path when resolving the OAuth return target', () => {
        expect(buildOAuthRedirectUrl('/todo', 'https://jprpic.github.io/OurLife/'))
            .toBe('https://jprpic.github.io/OurLife/todo');
    });

    it('keeps query parameters on the app base path', () => {
        expect(buildOAuthRedirectUrl('/?create-household=1', 'https://jprpic.github.io/OurLife/'))
            .toBe('https://jprpic.github.io/OurLife/?create-household=1');
    });
});
