import { TodoItem } from '../models/todo.model';

export const TODO_COMPLETION_WINDOW_MS = 10_000;

export function isTodoDone(todo: Pick<TodoItem, 'completedAt'>, now: number = Date.now()): boolean {
    if (!todo.completedAt) return false;
    return now - Date.parse(todo.completedAt) >= TODO_COMPLETION_WINDOW_MS;
}

export function isTodoActive(todo: Pick<TodoItem, 'completedAt'>, now: number = Date.now()): boolean {
    return !todo.completedAt || !isTodoDone(todo, now);
}

export function toggleFavorite<T extends Pick<TodoItem, 'favorite'>>(todo: T): T {
    return { ...todo, favorite: !todo.favorite };
}

export function toggleTodoCompletion<T extends Pick<TodoItem, 'completedAt' | 'favorite'>>(todo: T, isComplete: boolean, now: number = Date.now()): T {
    if (isComplete) {
        return {
            ...todo,
            completedAt: new Date(now).toISOString(),
        };
    }

    if (!todo.completedAt) {
        return todo;
    }

    return {
        ...todo,
        completedAt: null,
        favorite: isTodoDone(todo, now) ? false : todo.favorite,
    };
}

export function sortActiveTodos(todos: readonly TodoItem[], now: number = Date.now()): TodoItem[] {
    return [...todos]
        .filter((todo) => isTodoActive(todo, now))
        .sort((a, b) => {
            if (a.favorite !== b.favorite) {
                return Number(b.favorite) - Number(a.favorite);
            }

            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });
}
