export interface TodoStep {
    id: string;
    todoId: string;
    title: string;
    completed: boolean;
    position: number;
    syncStatus?: 'synced' | 'pending' | 'failed';
}