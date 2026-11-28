import { Inject, Injectable, InjectionToken } from '@angular/core';
import { createStore, del, get, getMany, keys, set, setMany, UseStore } from 'idb-keyval';

import { TodoItem } from '../models/todo.model';
import { TodoStep } from '../models/todo-step.model';
import { capitalizeTodoTitle } from '../utils/todo-title.utils';

export const TODO_STORE = new InjectionToken<UseStore>('TODO_STORE', {
    providedIn: 'root',
    factory: () => createStore('our-life-db', 'todo-store'),
});
const todosKey = 'todos';
const todoStepKeyPrefix = 'todo-step:';

@Injectable({ providedIn: 'root' })
export class TodoService {
    constructor(@Inject(TODO_STORE) private readonly store: UseStore) { }

    async getTodos(): Promise<TodoItem[]> {
        const todos = await get<TodoItem[]>(todosKey, this.store);
        return todos ?? [];
    }

    async getTodoSteps(todoId: string): Promise<TodoStep[]> {
        const steps = await this.getAllTodoSteps();
        return steps.filter((step) => step.todoId === todoId).sort((left, right) => left.position - right.position);
    }

    async addTodoStep(todoId: string, title: string): Promise<TodoStep | null> {
        if (!title.trim()) return null;
        if (!(await this.getTodos()).some((todo) => todo.id === todoId)) return null;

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

        const steps = await this.getAllTodoSteps();
        const step = steps.find((current) => current.id === id);
        if (!step) return null;

        const updatedStep = { ...step, title: capitalizeTodoTitle(title) };
        await set(`${todoStepKeyPrefix}${id}`, updatedStep, this.store);
        return updatedStep;
    }

    async toggleTodoStep(id: string): Promise<TodoStep | null> {
        const steps = await this.getAllTodoSteps();
        const step = steps.find((current) => current.id === id);
        if (!step) return null;

        const updatedStep = { ...step, completed: !step.completed };
        await set(`${todoStepKeyPrefix}${id}`, updatedStep, this.store);
        return updatedStep;
    }

    async reorderTodoSteps(todoId: string, orderedStepIds: string[]): Promise<TodoStep[]> {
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
        const todos = await this.getTodos();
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
        const todos = await this.getTodos();
        const updatedTodo = { ...todo, title: capitalizeTodoTitle(todo.title) };
        const updated = todos.map((item) => item.id === todo.id ? { ...item, ...updatedTodo } : item);
        return this.saveTodos(updated);
    }

    async deleteTodo(id: string): Promise<TodoItem[]> {
        const todos = await this.getTodos();
        const steps = await this.getAllTodoSteps();
        await Promise.all(steps
            .filter((step) => step.todoId === id)
            .map((step) => del(`${todoStepKeyPrefix}${step.id}`, this.store)));
        return this.saveTodos(todos.filter((todo) => todo.id !== id));
    }

    async toggleTodo(id: string): Promise<TodoItem[]> {
        const todos = await this.getTodos();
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
        const todos = await this.getTodos();
        const updated = todos.map((todo) => todo.id === id
            ? { ...todo, favorite: !todo.favorite }
            : todo);
        return this.saveTodos(updated);
    }

    private async saveTodos(todos: TodoItem[]): Promise<TodoItem[]> {
        await set(todosKey, todos, this.store);
        return todos;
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
