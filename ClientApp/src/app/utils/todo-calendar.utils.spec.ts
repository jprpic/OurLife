import { describe, expect, it } from 'vitest';

import { TodoItem } from '../models/todo.model';
import { buildCalendarMonth, CalendarDayCell, isValidCalendarDate } from './todo-calendar.utils';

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

function flatCells(weeks: CalendarDayCell[][]): CalendarDayCell[] {
    return weeks.flat();
}

function findCell(weeks: CalendarDayCell[][], date: string): CalendarDayCell {
    const cell = flatCells(weeks).find((candidate) => candidate.date === date);
    if (!cell) throw new Error(`Cell ${date} not found in grid`);
    return cell;
}

describe('isValidCalendarDate', () => {
    it('accepts canonical real calendar dates including leap days', () => {
        expect(isValidCalendarDate('2026-12-15')).toBe(true);
        expect(isValidCalendarDate('2026-01-01')).toBe(true);
        expect(isValidCalendarDate('2026-04-30')).toBe(true);
        expect(isValidCalendarDate('2028-02-29')).toBe(true);
        expect(isValidCalendarDate('2026-02-28')).toBe(true);
    });

    it('rejects impossible calendar dates', () => {
        expect(isValidCalendarDate('2025-02-29')).toBe(false);
        expect(isValidCalendarDate('2026-02-29')).toBe(false);
        expect(isValidCalendarDate('2026-02-30')).toBe(false);
        expect(isValidCalendarDate('2026-04-31')).toBe(false);
        expect(isValidCalendarDate('2026-13-01')).toBe(false);
        expect(isValidCalendarDate('2026-00-10')).toBe(false);
        expect(isValidCalendarDate('2026-12-00')).toBe(false);
        expect(isValidCalendarDate('2026-12-32')).toBe(false);
    });

    it('rejects missing and malformed values', () => {
        expect(isValidCalendarDate(null)).toBe(false);
        expect(isValidCalendarDate(undefined)).toBe(false);
        expect(isValidCalendarDate('')).toBe(false);
        expect(isValidCalendarDate('2026-1-5')).toBe(false);
        expect(isValidCalendarDate('15-12-2026')).toBe(false);
        expect(isValidCalendarDate('2026-12-15T00:00')).toBe(false);
        expect(isValidCalendarDate(' 2026-12-15')).toBe(false);
        expect(isValidCalendarDate('2026-12-15 ')).toBe(false);
        expect(isValidCalendarDate('20261215')).toBe(false);
    });
});

describe('buildCalendarMonth', () => {
    // 2026-12-15 is a Tuesday.
    const localNoon = new Date(2026, 11, 15, 12).getTime();

    describe('grid shape', () => {
        it('builds 5 Monday-first rows for December 2026 with real adjacent-month cells', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', []);

            expect(month.weeks).toHaveLength(5);
            for (const week of month.weeks) {
                expect(week).toHaveLength(7);
                expect(week.some((cell) => cell.inVisibleMonth)).toBe(true);
            }

            const cells = flatCells(month.weeks);
            expect(cells[0]).toMatchObject({
                date: '2026-11-30',
                dayNumber: 30,
                inVisibleMonth: false,
            });
            expect(cells.at(-1)).toMatchObject({
                date: '2027-01-03',
                dayNumber: 3,
                inVisibleMonth: false,
            });
            expect(cells.filter((cell) => cell.inVisibleMonth)).toHaveLength(31);

            // Leading cell is Monday 2026-11-30, trailing cell is Sunday 2027-01-03.
            expect(month.weeks[0][0].date).toBe('2026-11-30');
            expect(month.weeks[4][6].date).toBe('2027-01-03');
        });

        it('builds 4 all-in-month rows for February 2027 with no adjacent cells', () => {
            const februaryNoon = new Date(2027, 1, 10, 12).getTime();
            const month = buildCalendarMonth(februaryNoon, '2027-02-10', []);

            expect(month.weeks).toHaveLength(4);
            const cells = flatCells(month.weeks);
            expect(cells).toHaveLength(28);
            expect(cells.every((cell) => cell.inVisibleMonth)).toBe(true);
            expect(cells[0].date).toBe('2027-02-01');
            expect(cells.at(-1)?.date).toBe('2027-02-28');
        });

        it('derives the visible month from the selected date', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', []);
            expect(month.monthTitle).toBe('December 2026');

            // Selecting an adjacent-month cell date moves the month.
            const nextMonth = buildCalendarMonth(localNoon, '2027-01-02', []);
            expect(nextMonth.monthTitle).toBe('January 2027');
            expect(findCell(nextMonth.weeks, '2027-01-02')).toMatchObject({
                inVisibleMonth: true,
                isSelected: true,
            });
            expect(flatCells(month.weeks).some((cell) => cell.date === '2027-01-02')).toBe(true);
        });
    });

    describe('cell flags', () => {
        it('marks today and selected independently for the same cell', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', []);
            const cell = findCell(month.weeks, '2026-12-15');

            expect(cell).toMatchObject({
                isToday: true,
                isSelected: true,
                isBeforeToday: false,
            });
            expect(flatCells(month.weeks).filter((candidate) => candidate.isToday)).toHaveLength(1);
            expect(flatCells(month.weeks).filter((candidate) => candidate.isSelected)).toHaveLength(1);
        });

        it('computes before-today for in-month and adjacent-month cells using local dates', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', []);

            expect(findCell(month.weeks, '2026-11-30')).toMatchObject({
                isToday: false,
                isSelected: false,
                isBeforeToday: true,
            });
            expect(findCell(month.weeks, '2026-12-14')).toMatchObject({
                isToday: false,
                isSelected: false,
                isBeforeToday: true,
            });
            expect(findCell(month.weeks, '2026-12-16')).toMatchObject({
                isToday: false,
                isSelected: false,
                isBeforeToday: false,
            });
            expect(findCell(month.weeks, '2027-01-02')).toMatchObject({
                isToday: false,
                isSelected: false,
                isBeforeToday: false,
            });
        });

        it('marks a selected past date as before today', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-10', []);

            expect(month.selectedDateHeading).toBe('Thursday, 10 December 2026');
            expect(findCell(month.weeks, '2026-12-10')).toMatchObject({
                isBeforeToday: true,
                isSelected: true,
                isToday: false,
            });
        });

        it('selects a given selected date even when it is in a future month', () => {
            const month = buildCalendarMonth(localNoon, '2027-02-01', []);

            expect(month.monthTitle).toBe('February 2027');
            expect(findCell(month.weeks, '2027-02-01')).toMatchObject({
                isSelected: true,
                isBeforeToday: false,
                isToday: false,
            });
        });
    });

    describe('todo bucketing', () => {
        it('places a todo only on the cell matching its exact due date', () => {
            const due = makeTodo('due', '2026-12-20');
            const month = buildCalendarMonth(localNoon, '2026-12-15', [due]);

            expect(findCell(month.weeks, '2026-12-20').todos.map((todo) => todo.id)).toEqual(['due']);
            for (const cell of flatCells(month.weeks)) {
                if (cell.date !== '2026-12-20') {
                    expect(cell.todos).toEqual([]);
                }
            }
        });

        it('preserves input order when multiple todos share one date', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', [
                makeTodo('second', '2026-12-20'),
                makeTodo('other-day', '2026-12-21'),
                makeTodo('first', '2026-12-20'),
                makeTodo('third', '2026-12-20'),
            ]);

            expect(findCell(month.weeks, '2026-12-20').todos.map((todo) => todo.id)).toEqual([
                'second',
                'first',
                'third',
            ]);
            expect(findCell(month.weeks, '2026-12-21').todos.map((todo) => todo.id)).toEqual(['other-day']);
        });

        it('keeps overdue todos on their actual past dates and flags the cell', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', [
                makeTodo('overdue', '2026-12-10'),
            ]);

            const overdueCell = findCell(month.weeks, '2026-12-10');
            expect(overdueCell.isBeforeToday).toBe(true);
            expect(overdueCell.todos.map((todo) => todo.id)).toEqual(['overdue']);
            expect(findCell(month.weeks, '2026-12-15').todos).toEqual([]);
        });

        it('keeps undated todos off the grid', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', [
                makeTodo('undated-1', null),
                makeTodo('undated-2', null),
            ]);

            expect(flatCells(month.weeks).every((cell) => cell.todos.length === 0)).toBe(true);
        });

        it('keeps dated todos outside the visible grid off every cell but in hasAnyDatedTodo', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', [
                makeTodo('march', '2027-03-05'),
            ]);

            expect(flatCells(month.weeks).every((cell) => cell.todos.length === 0)).toBe(true);
            expect(month.hasAnyDatedTodo).toBe(true);
        });

        it('never mutates the supplied todos array', () => {
            const todos = [makeTodo('a', '2026-12-20'), makeTodo('b', null)];
            const snapshot = todos.slice();

            const month = buildCalendarMonth(localNoon, '2026-12-15', todos);

            expect(todos).toEqual(snapshot);
            expect(findCell(month.weeks, '2026-12-20').todos).not.toBe(todos);
        });
    });

    describe('hasAnyDatedTodo', () => {
        it('is false for empty input', () => {
            expect(buildCalendarMonth(localNoon, '2026-12-15', []).hasAnyDatedTodo).toBe(false);
        });

        it('is false for undated-only input', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', [makeTodo('undated', null)]);
            expect(month.hasAnyDatedTodo).toBe(false);
        });

        it('is true when active dated todos exist', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', [
                makeTodo('dated', '2026-12-20'),
                makeTodo('undated', null),
            ]);
            expect(month.hasAnyDatedTodo).toBe(true);
        });

        it('is true when dated todos exist only outside the visible month', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', [
                makeTodo('far', '2027-06-01'),
            ]);
            expect(month.hasAnyDatedTodo).toBe(true);
        });
    });

    describe('month navigation', () => {
        it('keeps the day of month when it exists in the adjacent month', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', []);
            expect(month.previousMonthDate).toBe('2026-11-15');
            expect(month.nextMonthDate).toBe('2027-01-15');
        });

        it('clamps 31 January to 31 December backwards and 28 February forwards', () => {
            const month = buildCalendarMonth(new Date(2026, 0, 31, 12).getTime(), '2026-01-31', []);
            expect(month.previousMonthDate).toBe('2025-12-31');
            expect(month.nextMonthDate).toBe('2026-02-28');
        });

        it('clamps 31 January to 29 February in a leap year', () => {
            const month = buildCalendarMonth(new Date(2028, 0, 31, 12).getTime(), '2028-01-31', []);
            expect(month.nextMonthDate).toBe('2028-02-29');
        });

        it('clamps 31 March forward to 30 April and backwards to 28 February', () => {
            const month = buildCalendarMonth(new Date(2026, 2, 31, 12).getTime(), '2026-03-31', []);
            expect(month.nextMonthDate).toBe('2026-04-30');
            expect(month.previousMonthDate).toBe('2026-02-28');
        });

        it('clamps 31 May forward to 30 June', () => {
            const month = buildCalendarMonth(new Date(2026, 4, 31, 12).getTime(), '2026-05-31', []);
            expect(month.nextMonthDate).toBe('2026-06-30');
        });

        it('clamps 31 December forward to 31 January of the next year', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-31', []);
            expect(month.nextMonthDate).toBe('2027-01-31');
            expect(month.previousMonthDate).toBe('2026-11-30');
        });
    });

    describe('English labels', () => {
        it('uses fixed Monday-first weekday headers', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', []);
            expect(month.weekdayHeaders).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
        });

        it('formats the selected-day heading with full weekday, no leading zero, and full month name', () => {
            expect(buildCalendarMonth(localNoon, '2026-12-15', []).selectedDateHeading)
                .toBe('Tuesday, 15 December 2026');
            expect(buildCalendarMonth(localNoon, '2026-01-01', []).selectedDateHeading)
                .toBe('Thursday, 1 January 2026');
            expect(buildCalendarMonth(localNoon, '2026-12-01', []).monthTitle)
                .toBe('December 2026');
        });
    });

    describe('full date labels', () => {
        it('formats in-month and adjacent-month cells in fixed English', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-15', []);

            expect(findCell(month.weeks, '2026-12-15').fullDateLabel).toBe('Tuesday, 15 December 2026');
            expect(findCell(month.weeks, '2026-12-01').fullDateLabel).toBe('Tuesday, 1 December 2026');
            expect(findCell(month.weeks, '2026-11-30').fullDateLabel).toBe('Monday, 30 November 2026');
            expect(findCell(month.weeks, '2027-01-03').fullDateLabel).toBe('Sunday, 3 January 2027');
        });

        it('matches the selected-date heading for the selected cell', () => {
            const month = buildCalendarMonth(localNoon, '2026-12-10', []);

            expect(findCell(month.weeks, '2026-12-10').fullDateLabel).toBe(month.selectedDateHeading);
        });
    });

    describe('midnight rollover', () => {
        it('flips today and before-today flags without changing grid shape or heading', () => {
            const beforeMidnight = new Date(2026, 11, 15, 23, 59, 59).getTime();
            const afterMidnight = new Date(2026, 11, 16, 0, 0, 1).getTime();

            const before = buildCalendarMonth(beforeMidnight, '2026-12-15', []);
            const after = buildCalendarMonth(afterMidnight, '2026-12-15', []);

            expect(after.monthTitle).toBe(before.monthTitle);
            expect(after.selectedDateHeading).toBe(before.selectedDateHeading);
            expect(after.weeks.map((week) => week.map((cell) => cell.date)))
                .toEqual(before.weeks.map((week) => week.map((cell) => cell.date)));

            expect(findCell(before.weeks, '2026-12-15')).toMatchObject({
                isToday: true,
                isBeforeToday: false,
                isSelected: true,
            });
            expect(findCell(after.weeks, '2026-12-15')).toMatchObject({
                isToday: false,
                isBeforeToday: true,
                isSelected: true,
            });
            expect(findCell(before.weeks, '2026-12-16')).toMatchObject({
                isToday: false,
                isBeforeToday: false,
            });
            expect(findCell(after.weeks, '2026-12-16')).toMatchObject({
                isToday: true,
                isBeforeToday: false,
            });
        });
    });
});
