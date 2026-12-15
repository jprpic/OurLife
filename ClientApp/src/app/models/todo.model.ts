import type { SyncState } from './sync.model';

export interface TodoItem {
    id: string;
    title: string;
    note?: string | null;
    createdAt: string;
    completedAt: string | null;
    dueDate: string | null;
    favorite: boolean;
    syncStatus?: SyncState;
    pendingFields?: string[];
}
