import { describe, expect, it } from 'vitest';

import { TodoItem } from '../models/todo.model';
import {
    TODO_COMPLETION_WINDOW_MS,
    isTodoActive,
    isTodoDone,
    sortActiveTodos,
    toggleFavorite,
    toggleTodoCompletion,
} from './todo-completion.utils';

describe('todo-completion utils', () => {
    const now = Date.parse('2026-12-15T12:00:00.000Z');

    it('uses a ten-second completion window', () => {
        expect(TODO_COMPLETION_WINDOW_MS).toBe(10_000);
    });

    it('treats a todo completed 9,999 ms ago as active and 10,000 ms ago as done', () => {
        const justInside: TodoItem = {
            id: '1',
            title: 'Write report',
            createdAt: '2026-12-15T11:00:00.000Z',
            completedAt: new Date(now - 9_999).toISOString(),
            dueDate: null,
            favorite: false,
        };
        const atBoundary: TodoItem = {
            ...justInside,
            completedAt: new Date(now - 10_000).toISOString(),
        };

        expect(isTodoDone(justInside, now)).toBe(false);
        expect(isTodoActive(justInside, now)).toBe(true);
        expect(isTodoDone(atBoundary, now)).toBe(true);
        expect(isTodoActive(atBoundary, now)).toBe(false);
    });

    it('treats a todo completed just now as active and an open todo as never done', () => {
        const justCompleted: TodoItem = {
            id: '1',
            title: 'Just completed',
            createdAt: '2026-12-15T11:00:00.000Z',
            completedAt: new Date(now).toISOString(),
            dueDate: null,
            favorite: false,
        };
        const open: TodoItem = { ...justCompleted, completedAt: null };

        expect(isTodoDone(justCompleted, now)).toBe(false);
        expect(isTodoActive(justCompleted, now)).toBe(true);
        expect(isTodoDone(open, now)).toBe(false);
        expect(isTodoActive(open, now)).toBe(true);
    });

    it('keeps favorites first in the active list while preserving creation order for non-favorites', () => {
        const olderFavorite = { id: '1', title: 'Old favorite', createdAt: '2024-01-01T00:00:00.000Z', completedAt: null, dueDate: null, favorite: true };
        const newerNonFavorite = { id: '2', title: 'New task', createdAt: '2024-01-02T00:00:00.000Z', completedAt: null, dueDate: null, favorite: false };
        const olderNonFavorite = { id: '3', title: 'Older task', createdAt: '2023-12-31T00:00:00.000Z', completedAt: null, dueDate: null, favorite: false };
        const newerFavorite = { id: '4', title: 'New favorite', createdAt: '2024-01-03T00:00:00.000Z', completedAt: null, dueDate: null, favorite: true };

        const sorted = sortActiveTodos([newerNonFavorite, olderFavorite, olderNonFavorite, newerFavorite], now);

        expect(sorted.map((todo) => todo.id)).toEqual(['4', '1', '2', '3']);
    });

    it('filters the active list by the completion window at the supplied now', () => {
        const recent = { id: '1', title: 'Recent', createdAt: '2024-01-01T00:00:00.000Z', completedAt: new Date(now - 9_999).toISOString(), dueDate: null, favorite: false };
        const stale = { id: '2', title: 'Stale', createdAt: '2024-01-02T00:00:00.000Z', completedAt: new Date(now - 10_000).toISOString(), dueDate: null, favorite: false };

        expect(sortActiveTodos([recent, stale], now).map((todo) => todo.id)).toEqual(['1']);
    });

    it('preserves favorite when completing and when reopening before the window has elapsed', () => {
        const original = { id: '1', title: 'Urgent task', createdAt: '2024-01-01T00:00:00.000Z', completedAt: null, favorite: true };
        const completed = toggleTodoCompletion(original, true, now);
        const reopened = toggleTodoCompletion(completed, false, now + 9_999);

        expect(completed.favorite).toBe(true);
        expect(completed.completedAt).not.toBeNull();
        expect(reopened.favorite).toBe(true);
        expect(reopened.completedAt).toBeNull();
    });

    it('preserves favorite when reopening a todo at or after the completion window', () => {
        const done = {
            id: '2',
            title: 'Done task',
            createdAt: '2024-01-01T00:00:00.000Z',
            completedAt: new Date(now - 10_000).toISOString(),
            favorite: true,
        };
        const reopened = toggleTodoCompletion(done, false, now);

        expect(reopened.favorite).toBe(true);
        expect(reopened.completedAt).toBeNull();
    });

    it('returns a non-completed todo unchanged when reopening', () => {
        const active = { id: '3', title: 'Active task', createdAt: '2024-01-01T00:00:00.000Z', completedAt: null, favorite: true };
        const reopened = toggleTodoCompletion(active, false, now);

        expect(reopened).toBe(active);
    });

    it('toggles favorite state without altering completion state', () => {
        const active = { id: '1', title: 'Review', createdAt: '2024-01-01T00:00:00.000Z', completedAt: null, favorite: false };
        const toggled = toggleFavorite(active);

        expect(toggled.favorite).toBe(true);
        expect(toggled.completedAt).toBeNull();
    });
});
