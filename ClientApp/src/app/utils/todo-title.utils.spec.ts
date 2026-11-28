import { describe, expect, it } from 'vitest';

import { capitalizeTodoTitle } from './todo-title.utils';

describe('capitalizeTodoTitle', () => {
    it('capitalizes the first letter of a lowercase task title', () => {
        expect(capitalizeTodoTitle('wash the dishes')).toBe('Wash the dishes');
    });

    it('preserves titles that already start with a capital letter', () => {
        expect(capitalizeTodoTitle('Wash the dishes')).toBe('Wash the dishes');
    });

    it('capitalizes the first letter after leading punctuation or symbols', () => {
        expect(capitalizeTodoTitle('"wash the dishes')).toBe('"Wash the dishes');
        expect(capitalizeTodoTitle('1 wash the dishes')).toBe('1 Wash the dishes');
    });
});