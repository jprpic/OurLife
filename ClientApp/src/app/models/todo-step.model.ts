import type { SyncState } from './sync.model';

export interface TodoStep {
    id: string;
    todoId: string;
    title: string;
    completed: boolean;
    position: number;
    syncStatus?: SyncState;
    pendingFields?: string[];
}