import '@angular/compiler';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TodoItem } from '../../models/todo.model';
import { CompletionCelebrationService } from '../../services/completion-celebration.service';
import { HouseholdContextService } from '../../services/household-context.service';
import { TodoService } from '../../services/todo.service';
import { TodoPageComponent } from './todo-page';

describe('TodoPageComponent live completion window', () => {
    let fixture: ComponentFixture<TodoPageComponent> | null = null;

    afterEach(() => {
        fixture?.destroy();
        fixture = null;
        vi.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('moves a recently completed todo into Done as the one-second clock crosses ten seconds', async () => {
        const now = Date.parse('2026-12-15T12:00:00.000Z');
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(now);

        const recentlyCompleted: TodoItem = {
            id: 'todo-1',
            title: 'Nearly done',
            createdAt: '2026-12-15T11:00:00.000Z',
            completedAt: new Date(now - 9_000).toISOString(),
            dueDate: null,
            favorite: false,
        };
        const service = {
            getTodos: vi.fn().mockResolvedValue({ source: 'personal', items: [recentlyCompleted] }),
            addTodo: vi.fn(),
            toggleTodo: vi.fn(),
            toggleTodoFavorite: vi.fn(),
            syncVersion: signal(0),
        };

        await TestBed.configureTestingModule({
            imports: [TodoPageComponent],
            providers: [
                { provide: TodoService, useValue: service },
                { provide: Router, useValue: { navigateByUrl: vi.fn() } },
                {
                    provide: HouseholdContextService,
                    useValue: {
                        activeContext: signal({ kind: 'personal' }),
                        memberships: signal([]),
                        selectionStatus: signal('verified'),
                        reconcileRemovedMembership: vi.fn(),
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(TodoPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.todo-row')?.textContent).toContain('Nearly done');
        expect(fixture.nativeElement.querySelector('.archive-row')).toBeNull();

        vi.advanceTimersByTime(1_000);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.todo-row')).toBeNull();
        expect(fixture.nativeElement.querySelector('.archive-row')?.textContent).toContain('Nearly done');
    });
});

describe('TodoPageComponent completion celebration', () => {
    let fixture: ComponentFixture<TodoPageComponent> | null = null;

    afterEach(() => {
        fixture?.destroy();
        fixture = null;
        TestBed.resetTestingModule();
    });

    function deferred<T>() {
        let resolve!: (value: T) => void;
        let reject!: (reason?: unknown) => void;
        const promise = new Promise<T>((resolvePromise, rejectPromise) => {
            resolve = resolvePromise;
            reject = rejectPromise;
        });
        return { promise, resolve, reject };
    }

    const activeTodo: TodoItem = {
        id: 'todo-1',
        title: 'Finish report',
        createdAt: '2026-12-15T11:00:00.000Z',
        completedAt: null,
        dueDate: null,
        favorite: false,
    };

    async function setup(todos: TodoItem[]) {
        const celebration = { play: vi.fn() };
        const service = {
            getTodos: vi.fn().mockResolvedValue({ source: 'personal', items: todos }),
            addTodo: vi.fn(),
            toggleTodo: vi.fn(),
            toggleTodoFavorite: vi.fn(),
            syncVersion: signal(0),
        };

        await TestBed.configureTestingModule({
            imports: [TodoPageComponent],
            providers: [
                { provide: TodoService, useValue: service },
                { provide: CompletionCelebrationService, useValue: celebration },
                { provide: Router, useValue: { navigateByUrl: vi.fn() } },
                {
                    provide: HouseholdContextService,
                    useValue: {
                        activeContext: signal({ kind: 'personal' }),
                        memberships: signal([]),
                        selectionStatus: signal('verified'),
                        reconcileRemovedMembership: vi.fn(),
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(TodoPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        return { service, celebration };
    }

    it('plays once only after completing an active todo resolves', async () => {
        const { service, celebration } = await setup([activeTodo]);
        const pending = deferred<TodoItem[]>();
        service.toggleTodo.mockReturnValue(pending.promise);

        const toggle = fixture!.nativeElement.querySelector('.todo-toggle') as HTMLButtonElement;
        toggle.click();
        await Promise.resolve();

        expect(celebration.play).not.toHaveBeenCalled();

        pending.resolve([{ ...activeTodo, completedAt: new Date().toISOString() }]);
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(celebration.play).toHaveBeenCalledTimes(1);
    });

    it('plays no confetti when the completion write fails', async () => {
        const { service, celebration } = await setup([activeTodo]);
        service.toggleTodo.mockRejectedValue(new Error('write failed'));

        const toggle = fixture!.nativeElement.querySelector('.todo-toggle') as HTMLButtonElement;
        toggle.click();
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(celebration.play).not.toHaveBeenCalled();
    });

    it('plays no confetti when reopening a completed todo', async () => {
        const completedTodo: TodoItem = {
            ...activeTodo,
            completedAt: new Date().toISOString(),
        };
        const { service, celebration } = await setup([completedTodo]);
        service.toggleTodo.mockResolvedValue([{ ...activeTodo, completedAt: null }]);

        const toggle = fixture!.nativeElement.querySelector('.todo-toggle') as HTMLButtonElement;
        toggle.click();
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(service.toggleTodo).toHaveBeenCalledWith(activeTodo.id);
        expect(celebration.play).not.toHaveBeenCalled();
    });
});
