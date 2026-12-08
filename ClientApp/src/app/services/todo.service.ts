import { Inject, Injectable, InjectionToken, Optional, computed } from '@angular/core';
import { createStore, del, get, getMany, keys, set, setMany, UseStore } from 'idb-keyval';

import { TodoItem } from '../models/todo.model';
import { TodoStep } from '../models/todo-step.model';
import { capitalizeTodoTitle } from '../utils/todo-title.utils';
import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';
import { HouseholdSyncEngine, SyncEntity, SyncScope } from './household-sync-engine';

export const TODO_STORE = new InjectionToken<UseStore>('TODO_STORE', {
    providedIn: 'root',
    factory: () => createStore('our-life-db', 'todo-store'),
});
const todosKey = 'todos';
const todoStepKeyPrefix = 'todo-step:';

export type TodoWriteErrorReason = 'needs-connection' | 'unavailable-membership';

export type TodoReadResult =
    | { source: 'personal' | 'local' | 'live'; items: TodoItem[] }
    | { source: 'cached'; items: TodoItem[]; cachedAt: string };

export type TodoStepReadResult =
    | { source: 'personal' | 'local' | 'live'; items: TodoStep[] }
    | { source: 'cached'; items: TodoStep[]; cachedAt: string };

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
        @Optional() private readonly syncEngine: HouseholdSyncEngine | null = null,
    ) { }

    /** Household sync attempts settled so far; always 0 for Personal context. */
    readonly syncVersion = computed(() => {
        const active = this.context?.activeContext();
        if (active?.kind !== 'household') return 0;
        return this.syncEngine?.syncVersion() ?? 0;
    });

    async getTodos(): Promise<TodoReadResult> {
        const household = this.activeHousehold();
        if (household) {
            const entities = await this.syncEngineOrThrow().read(this.syncScope(household.id), 'todo');
            return {
                source: 'local',
                items: entities.map((entity) => this.mapSyncTodo(entity))
                    .sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
            };
        }
        const todos = await get<TodoItem[]>(todosKey, this.store);
        return { source: 'personal', items: todos ?? [] };
    }

    async getTodoSteps(todoId: string): Promise<TodoStepReadResult> {
        const household = this.activeHousehold();
        if (household) {
            const entities = await this.syncEngineOrThrow().read(
                this.syncScope(household.id),
                'todo_step',
                todoId,
            );
            return {
                source: 'local',
                items: entities.map((entity) => this.mapSyncTodoStep(entity))
                    .sort((left, right) => left.position - right.position),
            };
        }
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
            if (!(await this.getTodos()).items.some((todo) => todo.id === todoId)) return null;
            const steps = (await this.getTodoSteps(todoId)).items;
            const position = steps.reduce((highest, step) => Math.max(highest, step.position + 1), 0);
            const entity = await this.syncEngineOrThrow().create(
                this.syncScope(household.id),
                'todo_step',
                { title: capitalizeTodoTitle(title), completed: false, position },
                todoId,
            );
            const created = (await this.getTodoSteps(todoId)).items
                .find((step) => step.id === entity.localId);
            return created ?? this.mapSyncTodoStep(entity);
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
            const entity = await this.findSyncEntity(household.id, 'todo_step', id);
            if (!entity) return null;
            const updated = await this.syncEngineOrThrow().patch(
                this.syncScope(household.id),
                'todo_step',
                id,
                'title',
                capitalizeTodoTitle(title),
            );
            if (!updated) return null;
            return this.mapSyncTodoStep(await this.findSyncEntity(household.id, 'todo_step', id) ?? updated);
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
            const step = await this.findSyncEntity(household.id, 'todo_step', id);
            if (!step) return null;
            const updated = await this.syncEngineOrThrow().patch(
                this.syncScope(household.id),
                'todo_step',
                id,
                'completed',
                step.fields['completed'] !== true,
            );
            if (!updated) return null;
            return this.mapSyncTodoStep(await this.findSyncEntity(household.id, 'todo_step', id) ?? updated);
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
            const todoSteps = (await this.getTodoSteps(todoId)).items;
            const currentIds = new Set(todoSteps.map((step) => step.id));
            if (orderedStepIds.length !== todoSteps.length
                || new Set(orderedStepIds).size !== todoSteps.length
                || orderedStepIds.some((id) => !currentIds.has(id))) {
                return todoSteps;
            }
            await Promise.all(orderedStepIds.map((id, position) => this.syncEngineOrThrow().patch(
                this.syncScope(household.id),
                'todo_step',
                id,
                'position',
                position,
            )));
            return (await this.getTodoSteps(todoId)).items;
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
            const step = await this.findSyncEntity(household.id, 'todo_step', id);
            if (!step) return [];
            const todoId = this.mapSyncTodoStep(step).todoId;
            await this.syncEngineOrThrow().delete(this.syncScope(household.id), 'todo_step', id);
            const remaining = (await this.getTodoSteps(todoId)).items;
            await Promise.all(remaining.map((item, position) => item.position === position
                ? Promise.resolve()
                : this.syncEngineOrThrow().patch(
                    this.syncScope(household.id),
                    'todo_step',
                    item.id,
                    'position',
                    position,
                )));
            return (await this.getTodoSteps(todoId)).items;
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
            await this.syncEngineOrThrow().create(this.syncScope(household.id), 'todo', {
                title: capitalizeTodoTitle(title),
                note: null,
                createdAt: new Date().toISOString(),
                completedAt: null,
                favorite: false,
            });
            return (await this.getTodos()).items;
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
            const current = await this.findSyncEntity(household.id, 'todo', todo.id);
            if (!current) return (await this.getTodos()).items;
            const engine = this.syncEngineOrThrow();
            const syncScope = this.syncScope(household.id);
            await Promise.all(this.changedTodoFields(current, todo)
                .map(([field, value]) => engine.patch(syncScope, 'todo', todo.id, field, value)));
            return (await this.getTodos()).items;
        }
        const todos = await this.readTodoItems();
        const updatedTodo = { ...todo, title: capitalizeTodoTitle(todo.title) };
        const updated = todos.map((item) => item.id === todo.id ? { ...item, ...updatedTodo } : item);
        return this.saveTodos(updated);
    }

    async deleteTodo(id: string): Promise<TodoItem[]> {
        const household = this.activeHousehold();
        if (household) {
            await this.syncEngineOrThrow().delete(this.syncScope(household.id), 'todo', id);
            return (await this.getTodos()).items;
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
            const current = await this.findSyncEntity(household.id, 'todo', id);
            if (!current) return (await this.getTodos()).items;
            const todo = this.mapSyncTodo(current);
            const isCompleting = !todo.completedAt;
            let completedAt = isCompleting ? new Date().toISOString() : null;
            let favorite = todo.favorite;
            if (!isCompleting) {
                const wasDone = !!todo.completedAt && (Date.now() - new Date(todo.completedAt).getTime()) >= 5 * 60 * 1000;
                if (wasDone) favorite = false;
            }
            const engine = this.syncEngineOrThrow();
            const syncScope = this.syncScope(household.id);
            await Promise.all([
                engine.patch(syncScope, 'todo', id, 'completedAt', completedAt),
                ...(favorite === todo.favorite ? [] : [engine.patch(syncScope, 'todo', id, 'favorite', favorite)]),
            ]);
            return (await this.getTodos()).items;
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
            const current = await this.findSyncEntity(household.id, 'todo', id);
            if (!current) return (await this.getTodos()).items;
            const todo = this.mapSyncTodo(current);
            await this.syncEngineOrThrow().patch(
                this.syncScope(household.id),
                'todo',
                id,
                'favorite',
                !todo.favorite,
            );
            return (await this.getTodos()).items;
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
        const selectionStatus = this.context.selectionStatus?.();
        if (selectionStatus !== 'unverified'
            && !this.context.memberships().some((membership) => membership.id === active.id)) {
            this.context.reconcileRemovedMembership(active.id);
            throw new TodoWriteError('unavailable-membership');
        }
        return active;
    }

    private syncEngineOrThrow(): HouseholdSyncEngine {
        if (!this.syncEngine) throw new TodoWriteError('needs-connection');
        return this.syncEngine;
    }

    private async readTodoItems(): Promise<TodoItem[]> {
        return (await this.getTodos()).items;
    }

    private syncScope(householdId: string): SyncScope {
        const accountId = this.auth?.user()?.id;
        if (!accountId) throw new TodoWriteError('needs-connection');
        return { accountId, householdId };
    }

    private async findSyncEntity(
        householdId: string,
        entityType: 'todo' | 'todo_step',
        localId: string,
    ): Promise<SyncEntity | null> {
        const entities = await this.syncEngineOrThrow().read(this.syncScope(householdId), entityType);
        return entities.find((entity) => entity.localId === localId) ?? null;
    }

    private changedTodoFields(current: SyncEntity, todo: TodoItem): Array<[string, unknown]> {
        const fields = current.fields;
        const changes: Array<[string, unknown]> = [];
        const title = capitalizeTodoTitle(todo.title);
        if (title !== String(fields['title'] ?? '')) changes.push(['title', title]);
        const note = todo.note ?? null;
        const currentNote = typeof fields['note'] === 'string' ? fields['note'] : null;
        if (note !== currentNote) changes.push(['note', note]);
        const completedAt = todo.completedAt ?? null;
        const currentCompletedAt = typeof fields['completedAt'] === 'string' ? fields['completedAt'] : null;
        if (completedAt !== currentCompletedAt) changes.push(['completedAt', completedAt]);
        const favorite = todo.favorite === true;
        if (favorite !== (fields['favorite'] === true)) changes.push(['favorite', favorite]);
        return changes;
    }

    private mapSyncTodo(entity: SyncEntity): TodoItem {
        const fields = entity.fields;
        return {
            id: entity.localId,
            title: String(fields['title'] ?? ''),
            pendingFields: entity.pendingFields,
            note: typeof fields['note'] === 'string' ? fields['note'] : null,
            createdAt: typeof fields['createdAt'] === 'string'
                ? fields['createdAt']
                : new Date().toISOString(),
            completedAt: typeof fields['completedAt'] === 'string' ? fields['completedAt'] : null,
            favorite: fields['favorite'] === true,
            syncStatus: entity.syncStatus,
        };
    }

    private mapSyncTodoStep(entity: SyncEntity): TodoStep {
        const fields = entity.fields;
        return {
            id: entity.localId,
            todoId: entity.parentLocalId ?? String(fields['todoId'] ?? ''),
            title: String(fields['title'] ?? ''),
            completed: fields['completed'] === true,
            position: typeof fields['position'] === 'number' ? fields['position'] : 0,
            pendingFields: entity.pendingFields,
            syncStatus: entity.syncStatus,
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
