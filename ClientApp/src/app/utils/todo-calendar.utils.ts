import { TodoItem } from '../models/todo.model';
import { localCalendarDate } from './todo-due-date.utils';

export interface CalendarDayCell {
    date: string;
    dayNumber: number;
    fullDateLabel: string;
    inVisibleMonth: boolean;
    isToday: boolean;
    isSelected: boolean;
    isBeforeToday: boolean;
    todos: TodoItem[];
}

export interface CalendarMonth {
    monthTitle: string;
    weekdayHeaders: readonly string[];
    weeks: CalendarDayCell[][];
    selectedDateHeading: string;
    previousMonthDate: string;
    nextMonthDate: string;
    hasAnyDatedTodo: boolean;
}

interface CalendarParts {
    year: number;
    month: number;
    day: number;
}

const MS_PER_DAY = 86_400_000;
const CANONICAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const WEEKDAY_NAMES = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
] as const;
const MONTH_NAMES = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
] as const;

function utcDate(year: number, month: number, day: number): Date {
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    // Setting the full UTC year avoids the Date.UTC 0-99 year remapping quirk.
    date.setUTCFullYear(year, month - 1, day);
    return date;
}

function utcDayNumber(parts: CalendarParts): number {
    return Math.floor(utcDate(parts.year, parts.month, parts.day).getTime() / MS_PER_DAY);
}

function dateFromDayNumber(dayNumber: number): CalendarParts {
    const date = new Date(dayNumber * MS_PER_DAY);
    return {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
    };
}

function serializeDate(parts: CalendarParts): string {
    return [
        String(parts.year).padStart(4, '0'),
        String(parts.month).padStart(2, '0'),
        String(parts.day).padStart(2, '0'),
    ].join('-');
}

function parseCanonicalDate(value: string): CalendarParts {
    const [year, month, day] = value.split('-').map(Number);
    return { year, month, day };
}

function lastDayOfMonth(year: number, month: number): number {
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month, 0);
    return date.getUTCDate();
}

function mondayFirstWeekdayIndex(parts: CalendarParts): number {
    const weekday = utcDate(parts.year, parts.month, parts.day).getUTCDay();
    return (weekday + 6) % 7;
}

function weekdayNameFor(dayNumber: number): string {
    const weekday = new Date(dayNumber * MS_PER_DAY).getUTCDay();
    return WEEKDAY_NAMES[weekday];
}

function formatYear(year: number): string {
    return String(year).padStart(4, '0');
}

function formatFullDate(dayNumber: number, parts: CalendarParts): string {
    return `${weekdayNameFor(dayNumber)}, ${parts.day} ${MONTH_NAMES[parts.month - 1]} ${formatYear(parts.year)}`;
}

function shiftMonthKeepingDay(selected: CalendarParts, delta: number): string {
    const totalMonths = selected.year * 12 + (selected.month - 1) + delta;
    const year = Math.floor(totalMonths / 12);
    const month = totalMonths - year * 12 + 1;
    const day = Math.min(selected.day, lastDayOfMonth(year, month));
    return serializeDate({ year, month, day });
}

export function isValidCalendarDate(value: string | null | undefined): value is string {
    if (typeof value !== 'string' || !CANONICAL_DATE_PATTERN.test(value)) return false;
    const { year, month, day } = parseCanonicalDate(value);
    if (month < 1 || month > 12) return false;
    return day >= 1 && day <= lastDayOfMonth(year, month);
}

export function buildCalendarMonth(
    now: number,
    selectedDate: string,
    todos: readonly TodoItem[],
): CalendarMonth {
    const localToday = localCalendarDate(now);
    const selected = parseCanonicalDate(selectedDate);
    const visible = { year: selected.year, month: selected.month };

    const todosByDate = new Map<string, TodoItem[]>();
    let hasAnyDatedTodo = false;
    for (const todo of todos) {
        if (!todo.dueDate) continue;
        hasAnyDatedTodo = true;
        const bucket = todosByDate.get(todo.dueDate);
        if (bucket) {
            bucket.push(todo);
        } else {
            todosByDate.set(todo.dueDate, [todo]);
        }
    }

    const firstOfMonth: CalendarParts = { year: visible.year, month: visible.month, day: 1 };
    const daysInVisibleMonth = lastDayOfMonth(visible.year, visible.month);
    const lastOfMonth: CalendarParts = { year: visible.year, month: visible.month, day: daysInVisibleMonth };
    const leadingCount = mondayFirstWeekdayIndex(firstOfMonth);
    const trailingCount = 6 - mondayFirstWeekdayIndex(lastOfMonth);
    const cellCount = leadingCount + daysInVisibleMonth + trailingCount;
    const firstCellDayNumber = utcDayNumber(firstOfMonth) - leadingCount;

    const cells: CalendarDayCell[] = [];
    for (let offset = 0; offset < cellCount; offset += 1) {
        const dayNumber = firstCellDayNumber + offset;
        const parts = dateFromDayNumber(dayNumber);
        const date = serializeDate(parts);
        cells.push({
            date,
            dayNumber: parts.day,
            fullDateLabel: formatFullDate(dayNumber, parts),
            inVisibleMonth: parts.year === visible.year && parts.month === visible.month,
            isToday: date === localToday,
            isSelected: date === selectedDate,
            isBeforeToday: date < localToday,
            todos: todosByDate.get(date) ?? [],
        });
    }

    const weeks: CalendarDayCell[][] = [];
    for (let index = 0; index < cells.length; index += 7) {
        weeks.push(cells.slice(index, index + 7));
    }

    const selectedDayNumber = utcDayNumber(selected);
    const monthName = MONTH_NAMES[visible.month - 1];

    return {
        monthTitle: `${monthName} ${formatYear(visible.year)}`,
        weekdayHeaders: WEEKDAY_HEADERS,
        weeks,
        selectedDateHeading: formatFullDate(selectedDayNumber, selected),
        previousMonthDate: shiftMonthKeepingDay(selected, -1),
        nextMonthDate: shiftMonthKeepingDay(selected, 1),
        hasAnyDatedTodo,
    };
}
