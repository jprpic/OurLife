import type { SyncEntityType, SyncState } from '../models/sync.model';

export interface SyncStateInput {
    state: SyncState | undefined;
    pendingFields?: string[];
    entityType: SyncEntityType;
    offline: boolean;
}

export interface SyncStateDescriptor {
    unsynced: boolean;
    message: string;
    pendingLabels: string[];
}

export interface SyncStatusCarrier {
    id: string;
    syncStatus?: SyncState;
    pendingFields?: string[];
}

export const SYNC_OFFLINE_MESSAGE = 'Offline. Changes are saved on this device.';

export const SYNC_FAILED_MESSAGE = 'Not synced yet. Changes are saved on this device and will retry the next time the app syncs.';

const pendingFieldLabels: Record<SyncEntityType, Record<string, string>> = {
    todo: {
        title: 'Title',
        note: 'Description',
        dueDate: 'Due date',
        completedAt: 'Completion',
        favorite: 'Favorite',
    },
    todo_step: {
        title: 'Title',
        completed: 'Completion',
        position: 'Order',
    },
    shopping_item: {
        title: 'Title',
        categoryId: 'Category',
        position: 'Order',
        checked: 'Checked',
    },
};

/**
 * Connectivity is only ever read lazily as a hint. A persisted failed operation is the
 * authoritative "unsynced" confirmation; no listener, timer, or polling is involved.
 */
export function isConfirmedOffline(): boolean {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function describeSyncState(input: SyncStateInput): SyncStateDescriptor {
    const unsynced = input.state === 'failed' || (input.state === 'pending' && input.offline);
    if (!unsynced) {
        return { unsynced: false, message: '', pendingLabels: [] };
    }

    const message = input.offline ? SYNC_OFFLINE_MESSAGE : SYNC_FAILED_MESSAGE;
    return { unsynced: true, message, pendingLabels: describePendingFields(input.entityType, input.pendingFields) };
}

export function describePendingFields(
    entityType: SyncEntityType,
    pendingFields: string[] | undefined,
): string[] {
    const labels = pendingFieldLabels[entityType];
    const mapped = (pendingFields ?? [])
        .map((field) => labels[field])
        .filter((label): label is string => !!label);
    return [...new Set(mapped)];
}

/**
 * Updates only `syncStatus` and `pendingFields`, matched by id. Item order, membership,
 * titles, notes, positions, and open drafts are never touched.
 */
export function mergeSyncState<T extends SyncStatusCarrier>(current: T[], fresh: readonly T[]): T[] {
    const freshById = new Map(fresh.map((item) => [item.id, item]));
    let changed = false;
    const merged = current.map((item) => {
        const next = freshById.get(item.id);
        if (!next) return item;
        if (next.syncStatus === item.syncStatus && samePendingFields(next.pendingFields, item.pendingFields)) {
            return item;
        }
        changed = true;
        return { ...item, syncStatus: next.syncStatus, pendingFields: next.pendingFields };
    });
    return changed ? merged : current;
}

function samePendingFields(left: string[] | undefined, right: string[] | undefined): boolean {
    const leftFields = left ?? [];
    const rightFields = right ?? [];
    return leftFields.length === rightFields.length
        && leftFields.every((field, index) => field === rightFields[index]);
}
