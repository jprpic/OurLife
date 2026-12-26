import { describe, expect, it } from 'vitest';

import { TodoItem } from '../models/todo.model';
import { groupTodosByDueDate } from './todo-due-date-groups.utils';

function makeTodo(id: string, dueDate: string | null): TodoItem {
    return {
        id,
        title: `Task ${id}`,
        createdAt: '2026-12-01T00:00:00.000Z',
        completedAt: null,
        dueDate,
        favorite: false,
    };
}

describe('groupTodosByDueDate', () => {
    const localNoon = new Date(2026, 11, 15, 12).getTime();

    it('returns an empty array for an empty input', () => {
        expect(groupTodosByDueDate([], localNoon)).toEqual([]);
    });

    it('collects todos from multiple past dates into one leading Overdue group', () => {
        const groups = groupTodosByDueDate([
            makeTodo('late-1', '2026-12-10'),
            makeTodo('late-2', '2026-12-14'),
            makeTodo('today', '2026-12-15'),
        ], localNoon);

        expect(groups.map((group) => group.label)).toEqual(['Overdue', 'Today']);
        expect(groups[0].kind).toBe('overdue');
        expect(groups[0].todos.map((todo) => todo.id)).toEqual(['late-1', 'late-2']);
    });

    it('labels day offsets with the fixed scheme and English weekday names', () => {
        // 2026-12-15 is a Tuesday.
        const dueDates = [
            '2026-12-15', // offset 0
            '2026-12-16', // offset 1
            '2026-12-17', // offset 2, Thursday
            '2026-12-20', // offset 5, Sunday
            '2026-12-21', // offset 6, Monday
            '2026-12-22', // offset 7, Tuesday
            '2026-12-28', // offset 13, Monday
            '2026-12-29', // offset 14, Tuesday
        ];
        const groups = groupTodosByDueDate(
            dueDates.map((dueDate, index) => makeTodo(`todo-${index}`, dueDate)),
            localNoon,
        );

        expect(groups.map((group) => group.label)).toEqual([
            'Today',
            'Tomorrow',
            'Thursday',
            'Sunday',
            'Monday',
            'Next Tuesday',
            'Next Monday',
            '29-12-2026',
        ]);
    });

    it('orders overdue first, day groups ascending by date, and undated last', () => {
        const groups = groupTodosByDueDate([
            makeTodo('undated', null),
            makeTodo('later', '2026-12-17'),
            makeTodo('overdue', '2026-12-14'),
            makeTodo('today', '2026-12-15'),
            makeTodo('tomorrow', '2026-12-16'),
        ], localNoon);

        expect(groups.map((group) => group.key)).toEqual([
            'overdue',
            '2026-12-15',
            '2026-12-16',
            '2026-12-17',
            'no-due-date',
        ]);
        expect(groups.map((group) => group.kind)).toEqual(['overdue', 'day', 'day', 'day', 'none']);
    });

    it('omits empty groups for gaps in dates', () => {
        const groups = groupTodosByDueDate([
            makeTodo('today', '2026-12-15'),
            makeTodo('next-week', '2026-12-22'),
        ], localNoon);

        expect(groups.map((group) => group.key)).toEqual(['2026-12-15', '2026-12-22']);
    });

    it('adds a trailing No due date group only when undated todos exist', () => {
        const withoutUndated = groupTodosByDueDate([
            makeTodo('dated', '2026-12-15'),
        ], localNoon);
        expect(withoutUndated.map((group) => group.key)).not.toContain('no-due-date');

        const withUndated = groupTodosByDueDate([
            makeTodo('dated', '2026-12-15'),
            makeTodo('undated-1', null),
            makeTodo('undated-2', null),
        ], localNoon);
        expect(withUndated.at(-1)).toMatchObject({ key: 'no-due-date', kind: 'none', label: 'No due date' });
        expect(withUndated.at(-1)?.todos.map((todo) => todo.id)).toEqual(['undated-1', 'undated-2']);
    });

    it('preserves input order within every group', () => {
        const groups = groupTodosByDueDate([
            makeTodo('overdue-b', '2026-12-14'),
            makeTodo('today-b', '2026-12-15'),
            makeTodo('overdue-a', '2026-12-10'),
            makeTodo('today-a', '2026-12-15'),
            makeTodo('undated-b', null),
            makeTodo('undated-a', null),
        ], localNoon);

        expect(groups[0].todos.map((todo) => todo.id)).toEqual(['overdue-b', 'overdue-a']);
        expect(groups[1].todos.map((todo) => todo.id)).toEqual(['today-b', 'today-a']);
        expect(groups[2].todos.map((todo) => todo.id)).toEqual(['undated-b', 'undated-a']);
    });

    it('compares due dates against the local calendar date rather than the UTC date', () => {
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

        const localTodayGroups = groupTodosByDueDate([makeTodo('local', localToday)], nearBoundary);
        expect(localTodayGroups).toHaveLength(1);
        expect(localTodayGroups[0]).toMatchObject({ kind: 'day', label: 'Today' });

        if (offset < 0) {
            const utcGroups = groupTodosByDueDate([makeTodo('utc', utcToday)], nearBoundary);
            expect(utcGroups[0].kind).toBe('overdue');
        } else if (offset > 0) {
            const utcGroups = groupTodosByDueDate([makeTodo('utc', utcToday)], nearBoundary);
            expect(utcGroups[0]).toMatchObject({ kind: 'day', label: 'Tomorrow' });
        }
    });

    it('moves and re-labels todos when now advances to the next local day', () => {
        const beforeMidnight = new Date(2026, 11, 15, 23, 59, 59).getTime();
        const afterMidnight = new Date(2026, 11, 16, 0, 0, 1).getTime();
        const todos = [
            makeTodo('due-today', '2026-12-15'),
            makeTodo('due-tomorrow', '2026-12-16'),
        ];

        const before = groupTodosByDueDate(todos, beforeMidnight);
        expect(before.map((group) => group.label)).toEqual(['Today', 'Tomorrow']);

        const after = groupTodosByDueDate(todos, afterMidnight);
        expect(after.map((group) => group.label)).toEqual(['Overdue', 'Today']);
        expect(after[0].todos.map((todo) => todo.id)).toEqual(['due-today']);
        expect(after[1].todos.map((todo) => todo.id)).toEqual(['due-tomorrow']);
    });
});
