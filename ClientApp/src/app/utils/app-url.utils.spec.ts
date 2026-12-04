import { describe, expect, it } from 'vitest';

import { buildAppUrl } from './app-url.utils';

describe('buildAppUrl', () => {
    it('keeps the production app base path when resolving a route', () => {
        expect(buildAppUrl('/todo', 'https://jprpic.github.io/OurLife/'))
            .toBe('https://jprpic.github.io/OurLife/todo');
    });

    it('keeps query parameters on the app base path', () => {
        expect(buildAppUrl('/?create-household=1', 'https://jprpic.github.io/OurLife/'))
            .toBe('https://jprpic.github.io/OurLife/?create-household=1');
    });
});
