import { Inject, Injectable, InjectionToken, Optional } from '@angular/core';
import { createStore, del, get, getMany, keys, set, setMany, UseStore } from 'idb-keyval';

import { TodoItem } from '../models/todo.model';
import { TodoStep } from '../models/todo-step.model';
import { capitalizeTodoTitle } from '../utils/todo-title.utils';
import { AuthService } from './auth.service';
import { HouseholdContextService, HouseholdSelectionStatus } from './household-context.service';

export const TODO_STORE = new InjectionToken<UseStore>('TODO_STORE', {
    providedIn: 'root',
    factory: () => createStore('our-life-db', 'todo-store'),
});
const todosKey = 'todos';
const todoStepKeyPrefix = 'todo-step:';

export type TodoWriteErrorReason = 'needs-connection' | 'unavailable-membership';

export type TodoReadResult =
    | { source: 'personal' | 'live'; items: TodoItem[] }
    | { source: 'cached'; items: TodoItem[]; cachedAt: string };

export type TodoStepReadResult =
    | { source: 'personal' | 'live'; items: TodoStep[] }
    | { source: 'cached'; items: TodoStep[]; cachedAt: string };

type HouseholdSnapshot<T> = { items: T[]; cachedAt: string };
const HOUSEHOLD_CACHE_FRESHNESS_MS = 7 * 24 * 60 * 60 * 1000;

export class TodoWriteError extends Error {
    constructor(readonly reason: TodoWriteErrorReason, readonly originalCause?: unknown) {
        super(reason);
        this.name = 'TodoWriteError';
    }
}

@Injectable({ providedIn: 'root' })
export class TodoService {
    constructor(
        @Inject(TODO_STORE) private readonly store: UseStore,
        @Optional() private readonly auth: AuthService | null = null,
        @Optional() private readonly context: HouseholdContextService | null = null,
    ) { }

    async getTodos(): Promise<TodoReadResult> {
        const household = this.activeHousehold();
        if (household) return this.getHouseholdTodosRead(household);
        const todos = await get<TodoItem[]>(todosKey, this.store);
        return { source: 'personal', items: todos ?? [] };
    }

    async getTodoSteps(todoId: string): Promise<TodoStepReadResult> {
        const household = this.activeHousehold();
        if (household) return this.getHouseholdTodoStepsRead(household, todoId);
        const steps = await this.getAllTodoSteps();
        return {
            source: 'personal',
            items: steps.filter((step) => step.todoId === todoId).sort((left, right) => left.position - right.position),
        };
    }

    async addTodoStep(todoId: string, title: string): Promise<TodoStep | null> {
        if (!title.trim()) return null;
        const household = this.activeHousehold();
        if (household) {
            if (!(await this.getHouseholdTodos(household.id)).some((todo) => todo.id === todoId)) return null;
            const steps = await this.getHouseholdTodoSteps(household.id, todoId);
            const position = steps.reduce((highest, step) => Math.max(highest, step.position + 1), 0);
            const { data, error } = await this.auth!.client
                .from('todo_steps')
                .insert({
                    household_id: household.id,
                    todo_id: todoId,
                    title: capitalizeTodoTitle(title),
                    completed: false,
                    position,
                })
                .select('id, todo_id, title, completed, position');
            if (error) throw new TodoWriteError('needs-connection');
            const row = Array.isArray(data) ? data[0] : null;
            return row ? this.mapTodoStep(row) : null;
        }
        if (!(await this.readTodoItems()).some((todo) => todo.id === todoId)) return null;

        const steps = await this.getAllTodoSteps();
        const todoSteps = steps.filter((step) => step.todoId === todoId);
        const step: TodoStep = {
            id: crypto.randomUUID(),
            todoId,
            title: capitalizeTodoTitle(title),
            completed: false,
            position: todoSteps.reduce((position, current) => Math.max(position, current.position + 1), 0),
        };
        await set(`${todoStepKeyPrefix}${step.id}`, step, this.store);
        return step;
    }

    async updateTodoStepTitle(id: string, title: string): Promise<TodoStep | null> {
        if (!title.trim()) return null;
        const household = this.activeHousehold();
        if (household) {
            const step = await this.getHouseholdStep(household.id, id);
            if (!step) return null;
            const { data, error } = await this.auth!.client
                .from('todo_steps')
                .update({ title: capitalizeTodoTitle(title) })
                .eq('household_id', household.id)
                .eq('id', id)
                .select('id, todo_id, title, completed, position');
            if (error) throw new TodoWriteError('needs-connection');
            const row = Array.isArray(data) ? data[0] : null;
            return row ? this.mapTodoStep(row) : null;
        }

        const steps = await this.getAllTodoSteps();
        const step = steps.find((current) => current.id === id);
        if (!step) return null;

        const updatedStep = { ...step, title: capitalizeTodoTitle(title) };
        await set(`${todoStepKeyPrefix}${id}`, updatedStep, this.store);
        return updatedStep;
    }

    async toggleTodoStep(id: string): Promise<TodoStep | null> {
        const household = this.activeHousehold();
        if (household) {
            const step = await this.getHouseholdStep(household.id, id);
            if (!step) return null;
            const { data, error } = await this.auth!.client
                .from('todo_steps')
                .update({ completed: !step.completed })
                .eq('household_id', household.id)
                .eq('id', id)
                .select('id, todo_id, title, completed, position');
            if (error) throw new TodoWriteError('needs-connection');
            const row = Array.isArray(data) ? data[0] : null;
            return row ? this.mapTodoStep(row) : null;
        }
        const steps = await this.getAllTodoSteps();
        const step = steps.find((current) => current.id === id);
        if (!step) return null;

        const updatedStep = { ...step, completed: !step.completed };
        await set(`${todoStepKeyPrefix}${id}`, updatedStep, this.store);
        return updatedStep;
    }

    async reorderTodoSteps(todoId: string, orderedStepIds: string[]): Promise<TodoStep[]> {
        const household = this.activeHousehold();
        if (household) {
            const todoSteps = await this.getHouseholdTodoSteps(household.id, todoId);
            const currentIds = new Set(todoSteps.map((step) => step.id));
            if (orderedStepIds.length !== todoSteps.length
                || new Set(orderedStepIds).size !== todoSteps.length
                || orderedStepIds.some((id) => !currentIds.has(id))) {
                return todoSteps;
            }
            for (let position = 0; position < orderedStepIds.length; position++) {
                const { error } = await this.auth!.client
                    .from('todo_steps')
                    .update({ position })
                    .eq('household_id', household.id)
                    .eq('todo_id', todoId)
                    .eq('id', orderedStepIds[position])
                    .select('id');
                if (error) throw new TodoWriteError('needs-connection');
            }
            return this.getHouseholdTodoSteps(household.id, todoId);
        }
        const steps = await this.getAllTodoSteps();
        const todoSteps = steps.filter((step) => step.todoId === todoId).sort((left, right) => left.position - right.position);
        const currentIds = new Set(todoSteps.map((step) => step.id));
        if (orderedStepIds.length !== todoSteps.length
            || new Set(orderedStepIds).size !== todoSteps.length
            || orderedStepIds.some((id) => !currentIds.has(id))) {
            return todoSteps;
        }

        const stepsById = new Map(todoSteps.map((step) => [step.id, step]));
        const reordered = orderedStepIds.map((id, position) => ({ ...stepsById.get(id)!, position }));
        await this.saveTodoSteps(reordered);
        return reordered;
    }

    async deleteTodoStep(id: string): Promise<TodoStep[]> {
        const household = this.activeHousehold();
        if (household) {
            const step = await this.getHouseholdStep(household.id, id);
            if (!step) return [];
            const { error } = await this.auth!.client
                .from('todo_steps')
                .delete()
                .eq('household_id', household.id)
                .eq('id', id)
                .select('id');
            if (error) throw new TodoWriteError('needs-connection');
            const remaining = await this.getHouseholdTodoSteps(household.id, step.todoId);
            for (let position = 0; position < remaining.length; position++) {
                if (remaining[position].position === position) continue;
                const { error: reorderError } = await this.auth!.client
                    .from('todo_steps')
                    .update({ position })
                    .eq('household_id', household.id)
                    .eq('todo_id', step.todoId)
                    .eq('id', remaining[position].id)
                    .select('id');
                if (reorderError) throw new TodoWriteError('needs-connection');
            }
            return this.getHouseholdTodoSteps(household.id, step.todoId);
        }
        const steps = await this.getAllTodoSteps();
        const removed = steps.find((step) => step.id === id);
        if (!removed) return [];

        const remainingForTodo = steps
            .filter((step) => step.todoId === removed.todoId && step.id !== id)
            .sort((left, right) => left.position - right.position)
            .map((step, position) => ({ ...step, position }));
        await del(`${todoStepKeyPrefix}${id}`, this.store);
        await this.saveTodoSteps(remainingForTodo);
        return remainingForTodo;
    }

    async addTodo(title: string): Promise<TodoItem[]> {
        if (!title.trim()) return this.readTodoItems();
        const household = this.activeHousehold();
        if (household) {
            const { data, error } = await this.auth!.client
                .from('todos')
                .insert({
                    household_id: household.id,
                    title: capitalizeTodoTitle(title),
                    description: null,
                    favorite: false,
                })
                .select('id, household_id, title, description, created_at, completed_at, favorite');
            if (error) throw new TodoWriteError('needs-connection');
            const row = Array.isArray(data) ? data[0] : null;
            if (!row) throw new TodoWriteError('needs-connection');
            return this.getHouseholdTodos(household.id);
        }
        const todos = await this.readTodoItems();
        const todo: TodoItem = {
            id: crypto.randomUUID(),
            title: capitalizeTodoTitle(title),
            note: null,
            createdAt: new Date().toISOString(),
            completedAt: null,
            favorite: false,
        };
        return this.saveTodos([todo, ...todos]);
    }

    async updateTodo(todo: TodoItem): Promise<TodoItem[]> {
        if (!todo.title.trim()) return this.readTodoItems();
        const household = this.activeHousehold();
        if (household) {
            const existing = await this.getHouseholdTodos(household.id);
            if (!existing.some((item) => item.id === todo.id)) return existing;
            const { data, error } = await this.auth!.client
                .from('todos')
                .update({
                    title: capitalizeTodoTitle(todo.title),
                    description: todo.note ?? null,
                    completed_at: todo.completedAt,
                    favorite: todo.favorite,
                })
                .eq('household_id', household.id)
                .eq('id', todo.id)
                .select('id, household_id, title, description, created_at, completed_at, favorite');
            if (error) throw new TodoWriteError('needs-connection');
            const row = Array.isArray(data) ? data[0] : null;
            if (!row) throw new TodoWriteError('needs-connection');
            return this.getHouseholdTodos(household.id);
        }
        const todos = await this.readTodoItems();
        const updatedTodo = { ...todo, title: capitalizeTodoTitle(todo.title) };
        const updated = todos.map((item) => item.id === todo.id ? { ...item, ...updatedTodo } : item);
        return this.saveTodos(updated);
    }

    async deleteTodo(id: string): Promise<TodoItem[]> {
        const household = this.activeHousehold();
        if (household) {
            const existing = await this.getHouseholdTodos(household.id);
            if (!existing.some((todo) => todo.id === id)) return existing;
            const { error } = await this.auth!.client
                .from('todos')
                .delete()
                .eq('household_id', household.id)
                .eq('id', id)
                .select('id');
            if (error) throw new TodoWriteError('needs-connection');
            return this.getHouseholdTodos(household.id);
        }
        const todos = await this.readTodoItems();
        const steps = await this.getAllTodoSteps();
        await Promise.all(steps
            .filter((step) => step.todoId === id)
            .map((step) => del(`${todoStepKeyPrefix}${step.id}`, this.store)));
        return this.saveTodos(todos.filter((todo) => todo.id !== id));
    }

    async toggleTodo(id: string): Promise<TodoItem[]> {
        const household = this.activeHousehold();
        if (household) {
            const todos = await this.getHouseholdTodos(household.id);
            const todo = todos.find((item) => item.id === id);
            if (!todo) return todos;
            const isCompleting = !todo.completedAt;
            let completedAt = isCompleting ? new Date().toISOString() : null;
            let favorite = todo.favorite;
            if (!isCompleting) {
                const wasDone = !!todo.completedAt && (Date.now() - new Date(todo.completedAt).getTime()) >= 5 * 60 * 1000;
                if (wasDone) favorite = false;
            }
            const { data, error } = await this.auth!.client
                .from('todos')
                .update({ completed_at: completedAt, favorite })
                .eq('household_id', household.id)
                .eq('id', id)
                .select('id, household_id, title, description, created_at, completed_at, favorite');
            if (error) throw new TodoWriteError('needs-connection');
            if (!Array.isArray(data) || data.length !== 1) throw new TodoWriteError('needs-connection');
            return this.getHouseholdTodos(household.id);
        }
        const todos = await this.readTodoItems();
        const updated = todos.map((todo) => {
            if (todo.id !== id) return todo;

            const isCompleting = !todo.completedAt;
            if (isCompleting) {
                return {
                    ...todo,
                    completedAt: new Date().toISOString(),
                };
            }

            const wasDone = !!todo.completedAt && (Date.now() - new Date(todo.completedAt).getTime()) >= 5 * 60 * 1000;
            return {
                ...todo,
                completedAt: null,
                favorite: wasDone ? false : todo.favorite,
            };
        });
        return this.saveTodos(updated);
    }

    async toggleTodoFavorite(id: string): Promise<TodoItem[]> {
        const household = this.activeHousehold();
        if (household) {
            const todos = await this.getHouseholdTodos(household.id);
            const todo = todos.find((item) => item.id === id);
            if (!todo) return todos;
            const { data, error } = await this.auth!.client
                .from('todos')
                .update({ favorite: !todo.favorite })
                .eq('household_id', household.id)
                .eq('id', id)
                .select('id, household_id, title, description, created_at, completed_at, favorite');
            if (error) throw new TodoWriteError('needs-connection');
            if (!Array.isArray(data) || data.length !== 1) throw new TodoWriteError('needs-connection');
            return this.getHouseholdTodos(household.id);
        }
        const todos = await this.readTodoItems();
        const updated = todos.map((todo) => todo.id === id
            ? { ...todo, favorite: !todo.favorite }
            : todo);
        return this.saveTodos(updated);
    }

    private async saveTodos(todos: TodoItem[]): Promise<TodoItem[]> {
        await set(todosKey, todos, this.store);
        return todos;
    }

    private activeHousehold(): { kind: 'household'; id: string; name: string } | null {
        if (!this.context) return null;
        const active = this.context.activeContext();
        if (active.kind !== 'household') return null;
        const selectionStatus = (this.context as HouseholdContextService & {
            selectionStatus?: () => HouseholdSelectionStatus;
        }).selectionStatus?.();
        if (selectionStatus !== 'unverified'
            && !this.context.memberships().some((membership) => membership.id === active.id)) {
            this.context.reconcileRemovedMembership(active.id);
            throw new TodoWriteError('unavailable-membership');
        }
        return active;
    }

    private requireClient(): NonNullable<AuthService['client']> {
        if (!this.auth) throw new TodoWriteError('needs-connection');
        return this.auth.client;
    }

    private async readTodoItems(): Promise<TodoItem[]> {
        return (await this.getTodos()).items;
    }

    private accountId(): string | null {
        return this.auth?.user()?.id ?? null;
    }

    private snapshotKey(householdId: string, resource: string): string {
        return `household:${this.accountId() ?? 'signed-out'}:${householdId}:${resource}`;
    }

    private async getHouseholdTodosRead(
        household: { kind: 'household'; id: string; name: string },
    ): Promise<TodoReadResult> {
        const key = this.snapshotKey(household.id, 'todos');
        try {
            const items = await this.getHouseholdTodos(household.id);
            await set(key, { items, cachedAt: new Date().toISOString() } satisfies HouseholdSnapshot<TodoItem>, this.store);
            return { source: 'live', items };
        } catch (error) {
            if (!this.isNetworkError(error)) throw new TodoWriteError('needs-connection');
            const snapshot = await get<HouseholdSnapshot<TodoItem>>(key, this.store);
            if (snapshot && Date.now() - new Date(snapshot.cachedAt).getTime() <= HOUSEHOLD_CACHE_FRESHNESS_MS) {
                return { source: 'cached', items: snapshot.items, cachedAt: snapshot.cachedAt };
            }
            throw new TodoWriteError('needs-connection');
        }
    }

    private async getHouseholdTodoStepsRead(
        household: { kind: 'household'; id: string; name: string },
        todoId: string,
    ): Promise<TodoStepReadResult> {
        const key = this.snapshotKey(household.id, `todo-steps:${todoId}`);
        try {
            const items = await this.getHouseholdTodoSteps(household.id, todoId);
            await set(key, { items, cachedAt: new Date().toISOString() } satisfies HouseholdSnapshot<TodoStep>, this.store);
            return { source: 'live', items };
        } catch (error) {
            if (!this.isNetworkError(error)) throw new TodoWriteError('needs-connection');
            const snapshot = await get<HouseholdSnapshot<TodoStep>>(key, this.store);
            if (snapshot && Date.now() - new Date(snapshot.cachedAt).getTime() <= HOUSEHOLD_CACHE_FRESHNESS_MS) {
                return { source: 'cached', items: snapshot.items, cachedAt: snapshot.cachedAt };
            }
            throw new TodoWriteError('needs-connection');
        }
    }

    private isNetworkError(error: unknown): boolean {
        if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
        if (error instanceof TodoWriteError) {
            if (error.originalCause) return this.isNetworkError(error.originalCause);
            return false;
        }
        if (!error || typeof error !== 'object') return false;
        const record = error as Record<string, unknown>;
        const message = typeof record['message'] === 'string' ? record['message'].toLowerCase() : '';
        return record['status'] === 0
            || message.includes('offline')
            || message.includes('network')
            || message.includes('fetch')
            || message.includes('connection');
    }

    private async getHouseholdTodos(householdId: string): Promise<TodoItem[]> {
        const client = this.requireClient();
        const { data, error } = await client
            .from('todos')
            .select('id, household_id, title, description, created_at, completed_at, favorite')
            .eq('household_id', householdId)
            .order('created_at', { ascending: false });
        if (error || !Array.isArray(data)) throw new TodoWriteError('needs-connection', error);
        return data.flatMap((row) => {
            if (!row || typeof row !== 'object') return [];
            const record = row as Record<string, unknown>;
            if (record['household_id'] !== householdId) return [];
            return [this.mapTodo(record)];
        });
    }

    private async getHouseholdTodoSteps(householdId: string, todoId: string): Promise<TodoStep[]> {
        const client = this.requireClient();
        const { data, error } = await client
            .from('todo_steps')
            .select('id, todo_id, title, completed, position')
            .eq('household_id', householdId)
            .eq('todo_id', todoId)
            .order('position', { ascending: true });
        if (error || !Array.isArray(data)) throw new TodoWriteError('needs-connection', error);
        return data.flatMap((row) => {
            if (!row || typeof row !== 'object') return [];
            const record = row as Record<string, unknown>;
            if (record['todo_id'] !== todoId) return [];
            return [this.mapTodoStep(record)];
        });
    }

    private async getHouseholdStep(householdId: string, stepId: string): Promise<TodoStep | null> {
        const client = this.requireClient();
        const { data, error } = await client
            .from('todo_steps')
            .select('id, todo_id, title, completed, position')
            .eq('household_id', householdId)
            .eq('id', stepId);
        if (error) throw new TodoWriteError('needs-connection');
        const row = Array.isArray(data) ? data[0] : null;
        return row && typeof row === 'object' ? this.mapTodoStep(row as Record<string, unknown>) : null;
    }

    private mapTodo(record: Record<string, unknown>): TodoItem {
        return {
            id: String(record['id']),
            title: String(record['title']),
            note: typeof record['description'] === 'string' ? record['description'] : null,
            createdAt: typeof record['created_at'] === 'string'
                ? record['created_at']
                : new Date().toISOString(),
            completedAt: typeof record['completed_at'] === 'string' ? record['completed_at'] : null,
            favorite: record['favorite'] === true,
        };
    }

    private mapTodoStep(record: Record<string, unknown>): TodoStep {
        return {
            id: String(record['id']),
            todoId: String(record['todo_id']),
            title: String(record['title']),
            completed: record['completed'] === true,
            position: typeof record['position'] === 'number' ? record['position'] : 0,
        };
    }

    private async getAllTodoSteps(): Promise<TodoStep[]> {
        const stepKeys = (await keys<string>(this.store)).filter((key) => key.startsWith(todoStepKeyPrefix));
        const steps = await getMany<TodoStep>(stepKeys, this.store);
        return steps.filter((step): step is TodoStep => step !== undefined);
    }

    private async saveTodoSteps(steps: TodoStep[]): Promise<void> {
        await setMany(steps.map((step): [string, TodoStep] => [`${todoStepKeyPrefix}${step.id}`, step]), this.store);
    }
}
