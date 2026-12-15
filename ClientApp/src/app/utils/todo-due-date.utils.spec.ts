import { describe, expect, it } from 'vitest';

import { formatTodoDueDate, isTodoDueDateOverdue } from './todo-due-date.utils';

describe('formatTodoDueDate', () => {
    it('formats canonical calendar dates as DD-MM-YYYY', () => {
        expect(formatTodoDueDate('2026-12-31')).toBe('31-12-2026');
        expect(formatTodoDueDate('2027-01-05')).toBe('05-01-2027');
    });
});

describe('isTodoDueDateOverdue', () => {
    const now = new Date(2026, 11, 15, 12, 0, 0).getTime();

    it('treats a date strictly before local today as overdue', () => {
        expect(isTodoDueDateOverdue('2026-12-14', now)).toBe(true);
    });

    it('treats today and future dates as not overdue', () => {
        expect(isTodoDueDateOverdue('2026-12-15', now)).toBe(false);
        expect(isTodoDueDateOverdue('2026-12-16', now)).toBe(false);
    });

    it('treats missing dates as not overdue', () => {
        expect(isTodoDueDateOverdue(null, now)).toBe(false);
        expect(isTodoDueDateOverdue(undefined, now)).toBe(false);
    });

    it('compares against the local calendar date rather than the UTC date', () => {
        const offset = new Date(2026, 11, 15).getTimezoneOffset();
        const nearBoundary = offset > 0
            ? new Date(2026, 11, 15, 23, 30).getTime()
            : new Date(2026, 11, 15, 0, 30).getTime();
        const local = new Date(nearBoundary);
        const localToday = [
            local.getFullYear(),
            String(local.getMonth() + 1).padStart(2, '0'),
            String(local.getDate()).padStart(2, '0'),
        ].join('-');
        const utcToday = [
            local.getUTCFullYear(),
            String(local.getUTCMonth() + 1).padStart(2, '0'),
            String(local.getUTCDate()).padStart(2, '0'),
        ].join('-');

        if (offset >= 0) {
            expect(isTodoDueDateOverdue(localToday, nearBoundary)).toBe(false);
        } else {
            expect(isTodoDueDateOverdue(utcToday, nearBoundary)).toBe(true);
        }
    });
});
