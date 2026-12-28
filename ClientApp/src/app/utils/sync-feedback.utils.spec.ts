import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SyncState } from '../models/sync.model';
import {
    SYNC_FAILED_MESSAGE,
    SYNC_OFFLINE_MESSAGE,
    describePendingFields,
    describeSyncState,
    isConfirmedOffline,
    mergeSyncState,
} from './sync-feedback.utils';

interface TestItem {
    id: string;
    title: string;
    syncStatus?: SyncState;
    pendingFields?: string[];
}

function stubOnline(online: boolean): void {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('describeSyncState', () => {
    it('shows no feedback for synced records', () => {
        expect(describeSyncState({ state: 'synced', entityType: 'todo', offline: false }))
            .toEqual({ unsynced: false, message: '', pendingLabels: [] });
    });

    it('shows no feedback for Personal records without any sync state', () => {
        expect(describeSyncState({ state: undefined, entityType: 'shopping_item', offline: true }))
            .toEqual({ unsynced: false, message: '', pendingLabels: [] });
    });

    it('does not flash a marker for pending work while connectivity is not confirmed offline', () => {
        expect(describeSyncState({ state: 'pending', entityType: 'todo', offline: false }).unsynced).toBe(false);
    });

    it('shows the offline message for pending work on a confirmed offline device', () => {
        expect(describeSyncState({ state: 'pending', entityType: 'todo', offline: true })).toEqual({
            unsynced: true,
            message: SYNC_OFFLINE_MESSAGE,
            pendingLabels: [],
        });
    });

    it('shows the retry message for a failed operation', () => {
        expect(describeSyncState({ state: 'failed', entityType: 'todo', offline: false })).toEqual({
            unsynced: true,
            message: SYNC_FAILED_MESSAGE,
            pendingLabels: [],
        });
    });

    it('prefers the offline message when a failed operation is also offline', () => {
        const descriptor = describeSyncState({ state: 'failed', entityType: 'todo', offline: true });

        expect(descriptor.unsynced).toBe(true);
        expect(descriptor.message).toBe(SYNC_OFFLINE_MESSAGE);
    });

    it('names pending fields for the given entity type and ignores unknown fields', () => {
        expect(describeSyncState({
            state: 'failed',
            entityType: 'todo',
            pendingFields: ['title', 'note', 'favorite', 'unknown'],
            offline: false,
        }).pendingLabels).toEqual(['Title', 'Description', 'Favorite']);

        expect(describePendingFields('todo_step', ['title', 'completed', 'position']))
            .toEqual(['Title', 'Completion', 'Order']);

        expect(describePendingFields('shopping_item', ['categoryId', 'position', 'checked', 'note']))
            .toEqual(['Category', 'Order', 'Checked']);
    });

    it('labels pending due-date changes for todo items', () => {
        expect(describePendingFields('todo', ['dueDate'])).toEqual(['Due date']);
    });
});

describe('isConfirmedOffline', () => {
    it('reports offline state from navigator.onLine', () => {
        stubOnline(false);
        expect(isConfirmedOffline()).toBe(true);
    });

    it('reports online state from navigator.onLine', () => {
        stubOnline(true);
        expect(isConfirmedOffline()).toBe(false);
    });
});

describe('mergeSyncState', () => {
    const current: TestItem[] = [
        { id: 'one', title: 'Keep me', syncStatus: 'failed', pendingFields: ['title'] },
        { id: 'two', title: 'Draft intact', syncStatus: 'pending' },
    ];

    it('updates only the status of matching records and leaves titles untouched', () => {
        const fresh: TestItem[] = [
            { id: 'one', title: 'Remote title', syncStatus: 'synced' },
            { id: 'two', title: 'Other remote title', syncStatus: 'failed', pendingFields: ['note'] },
        ];

        const merged = mergeSyncState(current, fresh);

        expect(merged).toEqual([
            { id: 'one', title: 'Keep me', syncStatus: 'synced', pendingFields: undefined },
            { id: 'two', title: 'Draft intact', syncStatus: 'failed', pendingFields: ['note'] },
        ]);
        expect(merged[0].title).toBe('Keep me');
    });

    it('keeps local membership and order while ignoring records missing from the fresh read', () => {
        const merged = mergeSyncState(current, [{ id: 'three', title: 'New remote', syncStatus: 'synced' }]);

        expect(merged).toBe(current);
    });

    it('returns the current array unchanged when nothing differs', () => {
        const fresh: TestItem[] = [
            { id: 'one', title: 'Keep me', syncStatus: 'failed', pendingFields: ['title'] },
            { id: 'two', title: 'Draft intact', syncStatus: 'pending' },
        ];

        expect(mergeSyncState(current, fresh)).toBe(current);
    });
});
