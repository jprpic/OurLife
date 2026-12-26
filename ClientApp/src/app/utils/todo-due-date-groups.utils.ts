import { TodoItem } from '../models/todo.model';
import { formatTodoDueDate, localCalendarDate } from './todo-due-date.utils';

export type TodoDueDateGroupKind = 'overdue' | 'day' | 'none';

export interface TodoDueDateGroup {
    key: string;
    kind: TodoDueDateGroupKind;
    label: string;
    todos: TodoItem[];
}

const WEEKDAYS = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
] as const;

const MS_PER_DAY = 86_400_000;

function utcDayNumber(date: string): number {
    const [year, month, day] = date.split('-').map(Number);
    return Date.UTC(year, month - 1, day) / MS_PER_DAY;
}

function dayOffset(localToday: string, date: string): number {
    return utcDayNumber(date) - utcDayNumber(localToday);
}

function weekdayName(date: string): string {
    const weekday = new Date(utcDayNumber(date) * MS_PER_DAY).getUTCDay();
    return WEEKDAYS[weekday];
}

function labelFor(date: string, offset: number): string {
    if (offset === 0) return 'Today';
    if (offset === 1) return 'Tomorrow';
    const weekday = weekdayName(date);
    if (offset >= 2 && offset <= 6) return weekday;
    if (offset >= 7 && offset <= 13) return `Next ${weekday}`;
    return formatTodoDueDate(date);
}

export function groupTodosByDueDate(todos: readonly TodoItem[], now: number): TodoDueDateGroup[] {
    if (todos.length === 0) return [];

    const localToday = localCalendarDate(now);
    const overdue: TodoItem[] = [];
    const daysByDate = new Map<string, TodoItem[]>();
    const undated: TodoItem[] = [];

    for (const todo of todos) {
        if (!todo.dueDate) {
            undated.push(todo);
        } else if (todo.dueDate < localToday) {
            overdue.push(todo);
        } else {
            const bucket = daysByDate.get(todo.dueDate);
            if (bucket) {
                bucket.push(todo);
            } else {
                daysByDate.set(todo.dueDate, [todo]);
            }
        }
    }

    const groups: TodoDueDateGroup[] = [];
    if (overdue.length) {
        groups.push({
            key: 'overdue',
            kind: 'overdue',
            label: 'Overdue',
            todos: overdue,
        });
    }

    for (const date of [...daysByDate.keys()].sort()) {
        groups.push({
            key: date,
            kind: 'day',
            label: labelFor(date, dayOffset(localToday, date)),
            todos: daysByDate.get(date)!,
        });
    }

    if (undated.length) {
        groups.push({
            key: 'no-due-date',
            kind: 'none',
            label: 'No due date',
            todos: undated,
        });
    }

    return groups;
}
