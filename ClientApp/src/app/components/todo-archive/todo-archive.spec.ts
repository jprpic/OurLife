import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { TodoItem } from '../../models/todo.model';
import { TodoArchiveComponent } from './todo-archive';

const doneTodo: TodoItem = {
    id: 'done-1',
    title: 'File paperwork',
    createdAt: '2026-01-01T00:00:00.000Z',
    completedAt: '2026-01-02T00:00:00.000Z',
    dueDate: null,
    favorite: false,
};

describe('TodoArchiveComponent', () => {
    let fixture: ComponentFixture<TodoArchiveComponent>;

    async function render(items: TodoItem[]): Promise<void> {
        await TestBed.configureTestingModule({ imports: [TodoArchiveComponent] }).compileComponents();
        fixture = TestBed.createComponent(TodoArchiveComponent);
        fixture.componentRef.setInput('todos', items);
        fixture.componentRef.setInput('visibleCount', 10);
        fixture.detectChanges();
    }

    it('emits the selected todo id when a done item is opened', async () => {
        await render([doneTodo]);
        const spy = vi.fn();
        const component = fixture.componentInstance as unknown as { selectTodo: (id: string) => void };

        fixture.componentInstance.todoSelected.subscribe(spy);
        component.selectTodo('done-1');

        expect(spy).toHaveBeenCalledWith('done-1');
    });

    it('renders the item marker for a failed completed todo', async () => {
        await render([{ ...doneTodo, syncStatus: 'failed' }]);

        expect(fixture.nativeElement.querySelector('.sync-marker')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.sync-detail')).toBeNull();
    });

    it('renders no marker for a synced completed todo', async () => {
        await render([{ ...doneTodo, syncStatus: 'synced' }]);

        expect(fixture.nativeElement.querySelector('.sync-marker')).toBeNull();
    });

    it('renders no favorite star for a favorite done item', async () => {
        await render([{ ...doneTodo, favorite: true }]);

        expect(fixture.nativeElement.querySelector('.favorite-toggle')).toBeNull();
        expect(fixture.nativeElement.querySelector('[aria-label*="favorite"]')).toBeNull();
    });

    it('describes the ten-second settling window when the archive is empty', async () => {
        await render([]);

        expect(fixture.nativeElement.querySelector('.archive-empty')?.textContent)
            .toContain('Completed tasks settle here after 10 seconds.');
    });
});
