import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TodoItem } from '../../models/todo.model';
import { TodoListComponent } from './todo-list';

const todo: TodoItem = {
    id: 'todo-1',
    title: 'Water plants',
    createdAt: '2026-01-01T00:00:00.000Z',
    completedAt: null,
    dueDate: null,
    favorite: false,
};

describe('TodoListComponent', () => {
    let fixture: ComponentFixture<TodoListComponent>;

    afterEach(() => {
        vi.restoreAllMocks();
    });

    const localNoon = new Date(2026, 11, 15, 12).getTime();

    async function render(items: TodoItem[], now: number = localNoon): Promise<void> {
        await TestBed.configureTestingModule({ imports: [TodoListComponent] }).compileComponents();
        fixture = TestBed.createComponent(TodoListComponent);
        fixture.componentRef.setInput('todos', items);
        fixture.componentRef.setInput('now', now);
        fixture.detectChanges();
    }

    it('emits the selected todo id when a row is opened', async () => {
        await render([todo]);
        const spy = vi.fn();
        const component = fixture.componentInstance as unknown as { activateTodo: (id: string) => void };

        fixture.componentInstance.todoSelected.subscribe(spy);
        component.activateTodo('todo-1');

        expect(spy).toHaveBeenCalledWith('todo-1');
    });

    it('emits the toggled todo id when the completion control is used', async () => {
        await render([todo]);
        const spy = vi.fn();
        const component = fixture.componentInstance as unknown as { toggleTodo: (id: string) => void };

        fixture.componentInstance.todoToggled.subscribe(spy);
        component.toggleTodo('todo-2');

        expect(spy).toHaveBeenCalledWith('todo-2');
    });

    it('renders a calm item marker for a failed todo', async () => {
        await render([{ ...todo, syncStatus: 'failed' }]);

        expect(fixture.nativeElement.querySelector('.sync-marker')?.textContent.trim()).toBe('Unsynced');
        expect(fixture.nativeElement.querySelector('.sync-detail')).toBeNull();
    });

    it('does not flash a marker for pending work while online', async () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        await render([{ ...todo, syncStatus: 'pending' }]);

        expect(fixture.nativeElement.querySelector('.sync-marker')).toBeNull();
    });

    it('renders the marker for pending work while confirmed offline', async () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        await render([{ ...todo, syncStatus: 'pending' }]);

        expect(fixture.nativeElement.querySelector('.sync-marker')).not.toBeNull();
    });

    it('renders no sync feedback for Personal todos', async () => {
        await render([todo]);

        expect(fixture.nativeElement.querySelector('.sync-marker')).toBeNull();
        expect(fixture.nativeElement.querySelector('.sync-detail')).toBeNull();
    });

    it('renders a DD-MM-YYYY due label without overdue styling for a future due date', async () => {
        await render([{ ...todo, dueDate: '2026-12-31' }]);

        const label = fixture.nativeElement.querySelector('.todo-due-date') as HTMLElement | null;
        expect(label?.textContent?.trim()).toBe('31-12-2026');
        expect(label?.classList.contains('overdue')).toBe(false);
    });

    it('marks an active row overdue when the due date is before today', async () => {
        await render([{ ...todo, dueDate: '2026-12-14' }]);

        expect(fixture.nativeElement.querySelector('.todo-due-date')?.classList.contains('overdue')).toBe(true);
    });

    it('treats today and future due dates as normal due dates', async () => {
        await render([{ ...todo, dueDate: '2026-12-15' }]);
        expect(fixture.nativeElement.querySelector('.todo-due-date')?.classList.contains('overdue')).toBe(false);

        fixture.componentRef.setInput('todos', [{ ...todo, dueDate: '2026-12-16' }]);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.todo-due-date')?.classList.contains('overdue')).toBe(false);
    });

    it('renders no due label when a todo has no due date', async () => {
        await render([{ ...todo, dueDate: null }]);

        expect(fixture.nativeElement.querySelector('.todo-due-date')).toBeNull();
    });

    it('re-evaluates overdue styling when the clock rolls to the next local day', async () => {
        await render([{ ...todo, dueDate: '2026-12-15' }]);
        expect(fixture.nativeElement.querySelector('.todo-due-date')?.classList.contains('overdue')).toBe(false);

        fixture.componentRef.setInput('now', new Date(2026, 11, 16, 0, 0, 1).getTime());
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.todo-due-date')?.classList.contains('overdue')).toBe(true);
    });
});
