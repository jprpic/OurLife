import 'fake-indexeddb/auto';

import { createStore } from 'idb-keyval';
import { describe, expect, it } from 'vitest';

import { TodoService } from './todo.service';

describe('TodoService todo steps', () => {
    it('adds non-empty steps at the end and keeps them after the service is recreated', async () => {
        const store = createStore(`todo-steps-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const todo = (await service.addTodo('Meal prep'))[0];

        expect(await service.addTodoStep('missing-todo', 'orphan step')).toBeNull();
        expect(await service.addTodoStep(todo.id, 'prepare ingredients')).toMatchObject({
            todoId: todo.id,
            title: 'Prepare ingredients',
            completed: false,
            position: 0,
        });
        expect(await service.addTodoStep(todo.id, 'chop vegetables')).toMatchObject({
            todoId: todo.id,
            title: 'Chop vegetables',
            completed: false,
            position: 1,
        });
        expect(await service.addTodoStep(todo.id, '   ')).toBeNull();

        const reloaded = new TodoService(store);
        const steps = await reloaded.getTodoSteps(todo.id);
        expect(steps.map(({ title, position }) => ({ title, position }))).toEqual([
            { title: 'Prepare ingredients', position: 0 },
            { title: 'Chop vegetables', position: 1 },
        ]);
    });

    it('reorders only one todo steps and preserves their completion state', async () => {
        const store = createStore(`todo-steps-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const firstTodo = (await service.addTodo('First parent'))[0];
        const secondTodo = (await service.addTodo('Second parent'))[0];
        const firstStep = await service.addTodoStep(firstTodo.id, 'first');
        const secondStep = await service.addTodoStep(firstTodo.id, 'second');
        const otherStep = await service.addTodoStep(secondTodo.id, 'other todo');
        await service.toggleTodoStep(secondStep!.id);

        await service.reorderTodoSteps(firstTodo.id, [secondStep!.id, firstStep!.id]);

        const reloaded = new TodoService(store);
        const reordered = await reloaded.getTodoSteps(firstTodo.id);
        expect(reordered.map(({ id, position, completed }) => ({ id, position, completed }))).toEqual([
            { id: secondStep!.id, position: 0, completed: true },
            { id: firstStep!.id, position: 1, completed: false },
        ]);
        expect(await reloaded.getTodoSteps(secondTodo.id)).toMatchObject([
            { id: otherStep!.id, title: 'Other todo', position: 0, completed: false },
        ]);
    });

    it('saves a capitalized title explicitly and deletes only the selected step', async () => {
        const store = createStore(`todo-steps-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const todo = (await service.addTodo('Edit steps'))[0];
        const editedStep = await service.addTodoStep(todo.id, 'original');
        const remainingStep = await service.addTodoStep(todo.id, 'keep this');

        expect(await service.updateTodoStepTitle(editedStep!.id, 'updated title')).toMatchObject({
            id: editedStep!.id,
            title: 'Updated title',
            completed: false,
            position: 0,
        });
        expect(await service.updateTodoStepTitle(editedStep!.id, '  ')).toBeNull();
        expect(await service.deleteTodoStep(editedStep!.id)).toMatchObject([
            { id: remainingStep!.id, title: 'Keep this', completed: false, position: 0 },
        ]);

        const reloaded = new TodoService(store);
        expect(await reloaded.getTodoSteps(todo.id)).toMatchObject([
            { id: remainingStep!.id, title: 'Keep this', position: 0 },
        ]);
    });

    it('keeps step completion independent from parent todo completion', async () => {
        const store = createStore(`todo-steps-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const todos = await service.addTodo('parent todo');
        const step = await service.addTodoStep(todos[0].id, 'child action');

        await service.toggleTodoStep(step!.id);
        expect((await service.getTodos())[0].completedAt).toBeNull();
        expect((await service.getTodoSteps(todos[0].id))[0].completed).toBe(true);

        await service.toggleTodo(todos[0].id);
        expect((await service.getTodos())[0].completedAt).not.toBeNull();
        expect((await service.getTodoSteps(todos[0].id))[0].completed).toBe(true);

        await service.toggleTodo(todos[0].id);
        expect((await service.getTodos())[0].completedAt).toBeNull();
        expect((await service.getTodoSteps(todos[0].id))[0].completed).toBe(true);

        await service.toggleTodoStep(step!.id);
        expect((await service.getTodos())[0].completedAt).toBeNull();
        expect((await service.getTodoSteps(todos[0].id))[0].completed).toBe(false);
    });

    it('removes a deleted todo and its steps without affecting other todos', async () => {
        const store = createStore(`todo-steps-${crypto.randomUUID()}`, 'test-store');
        const service = new TodoService(store);
        const deletedTodo = (await service.addTodo('Delete parent'))[0];
        const retainedTodo = (await service.addTodo('Keep parent'))[0];
        await service.addTodoStep(deletedTodo.id, 'remove this step');
        const retainedStep = await service.addTodoStep(retainedTodo.id, 'keep this step');

        await service.deleteTodo(deletedTodo.id);

        const reloaded = new TodoService(store);
        expect((await reloaded.getTodos()).map(({ id }) => id)).toEqual([retainedTodo.id]);
        expect(await reloaded.getTodoSteps(deletedTodo.id)).toEqual([]);
        expect(await reloaded.getTodoSteps(retainedTodo.id)).toMatchObject([
            { id: retainedStep!.id, title: 'Keep this step', position: 0 },
        ]);
    });
});