import '@angular/compiler';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TodoItem } from '../../models/todo.model';
import { CompletionCelebrationService } from '../../services/completion-celebration.service';
import { HouseholdContextService } from '../../services/household-context.service';
import { TodoService } from '../../services/todo.service';
import { TODO_GROUP_BY_DATE_STORAGE_KEY, TodoPageComponent } from './todo-page';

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

describe('TodoPageComponent due-date grouping', () => {
    let fixture: ComponentFixture<TodoPageComponent> | null = null;

    beforeEach(() => {
        localStorage.clear();
    });

    afterEach(() => {
        fixture?.destroy();
        fixture = null;
        localStorage.clear();
        vi.restoreAllMocks();
        vi.useRealTimers();
        TestBed.resetTestingModule();
    });

    const localNoon = new Date(2026, 11, 15, 12, 0, 0).getTime();

    function makeTodo(id: string, dueDate: string | null, overrides: Partial<TodoItem> = {}): TodoItem {
        return {
            id,
            title: `Task ${id}`,
            createdAt: '2026-12-15T10:00:00.000Z',
            completedAt: null,
            dueDate,
            favorite: false,
            ...overrides,
        };
    }

    function freezeClock(now: number): void {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(now);
    }

    async function setup(
        todos: TodoItem[],
        activeContext = signal<{ kind: 'personal' } | { kind: 'household'; id: string; name: string }>({
            kind: 'personal',
        }),
    ) {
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
                { provide: CompletionCelebrationService, useValue: { play: vi.fn() } },
                { provide: Router, useValue: { navigateByUrl: vi.fn() } },
                {
                    provide: HouseholdContextService,
                    useValue: {
                        activeContext,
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
        return { service, activeContext };
    }

    function headingLabels(): string[] {
        return Array.from(
            fixture!.nativeElement.querySelectorAll('.due-date-group h3') as NodeListOf<HTMLElement>,
        ).map((heading) => heading.textContent?.trim() ?? '');
    }

    it('defaults to ungrouped and switches grouped view immediately and back', async () => {
        freezeClock(localNoon);
        await setup([
            makeTodo('overdue', '2026-12-14'),
            makeTodo('today', '2026-12-15'),
            makeTodo('undated', null),
        ]);

        const toggle = () => fixture!.nativeElement.querySelector('.group-toggle') as HTMLButtonElement;
        expect(toggle().getAttribute('aria-pressed')).toBe('false');
        expect(fixture!.nativeElement.querySelector('.section-label')?.textContent?.trim()).toBe('Today');
        expect(fixture!.nativeElement.querySelector('#active-heading')?.textContent?.trim()).toBe('On the list');
        expect(fixture!.nativeElement.querySelector('.count')?.textContent?.trim()).toBe('3');
        expect(fixture!.nativeElement.querySelectorAll('.due-date-group')).toHaveLength(0);
        expect(fixture!.nativeElement.querySelectorAll('.todo-list')).toHaveLength(1);

        toggle().click();
        fixture!.detectChanges();

        expect(toggle().getAttribute('aria-pressed')).toBe('true');
        expect(fixture!.nativeElement.querySelector('.section-label')?.textContent?.trim()).toBe('By due date');
        expect(fixture!.nativeElement.querySelector('#active-heading')?.textContent?.trim()).toBe('On the list');
        expect(fixture!.nativeElement.querySelector('.count')?.textContent?.trim()).toBe('3');
        expect(headingLabels()).toEqual(['Overdue', 'Today', 'No due date']);

        toggle().click();
        fixture!.detectChanges();

        expect(toggle().getAttribute('aria-pressed')).toBe('false');
        expect(fixture!.nativeElement.querySelector('.section-label')?.textContent?.trim()).toBe('Today');
        expect(fixture!.nativeElement.querySelectorAll('.due-date-group')).toHaveLength(0);
        expect(fixture!.nativeElement.querySelectorAll('.todo-list')).toHaveLength(1);
        expect(fixture!.nativeElement.querySelector('.count')?.textContent?.trim()).toBe('3');
    });

    it('keeps a recently completed todo in its group until it settles into the ungrouped Done archive', async () => {
        freezeClock(localNoon);
        await setup([
            makeTodo('recent', '2026-12-15', {
                title: 'Nearly done',
                completedAt: new Date(localNoon - 9_000).toISOString(),
            }),
        ]);
        (fixture!.nativeElement.querySelector('.group-toggle') as HTMLButtonElement).click();
        fixture!.detectChanges();

        expect(headingLabels()).toEqual(['Today']);
        expect(fixture!.nativeElement.querySelector('.due-date-group .todo-row')?.textContent).toContain('Nearly done');
        expect(fixture!.nativeElement.querySelector('.archive-row')).toBeNull();

        vi.advanceTimersByTime(1_000);
        fixture!.detectChanges();

        expect(fixture!.nativeElement.querySelectorAll('.due-date-group')).toHaveLength(0);
        expect(fixture!.nativeElement.querySelector('.empty-state')).not.toBeNull();
        expect(fixture!.nativeElement.querySelector('.archive-row')?.textContent).toContain('Nearly done');
        expect(fixture!.nativeElement.querySelector('.archive .due-date-group')).toBeNull();
        expect(fixture!.nativeElement.querySelector('.archive h3')).toBeNull();
    });

    it('moves and re-labels groups as the one-second clock crosses local midnight', async () => {
        freezeClock(new Date(2026, 11, 15, 23, 59, 59).getTime());
        await setup([
            makeTodo('due-today', '2026-12-15'),
            makeTodo('due-tomorrow', '2026-12-16'),
        ]);
        (fixture!.nativeElement.querySelector('.group-toggle') as HTMLButtonElement).click();
        fixture!.detectChanges();
        expect(headingLabels()).toEqual(['Today', 'Tomorrow']);

        vi.advanceTimersByTime(1_000);
        fixture!.detectChanges();

        expect(headingLabels()).toEqual(['Overdue', 'Today']);
    });

    it('keeps the grouping preference when the active context switches between Personal and Household', async () => {
        freezeClock(localNoon);
        const { activeContext } = await setup([makeTodo('personal-today', '2026-12-15')]);
        (fixture!.nativeElement.querySelector('.group-toggle') as HTMLButtonElement).click();
        fixture!.detectChanges();
        expect(headingLabels()).toEqual(['Today']);

        activeContext.set({ kind: 'household', id: 'household-1', name: 'Home' });
        fixture!.detectChanges();
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(fixture!.nativeElement.querySelector('.group-toggle')?.getAttribute('aria-pressed')).toBe('true');
        expect(fixture!.nativeElement.querySelector('.section-label')?.textContent?.trim()).toBe('By due date');
        expect(headingLabels()).toEqual(['Today']);
    });

    it('restores the grouping preference from local storage when the page is created', async () => {
        localStorage.setItem(TODO_GROUP_BY_DATE_STORAGE_KEY, 'true');
        freezeClock(localNoon);
        await setup([makeTodo('today', '2026-12-15')]);

        expect(fixture!.nativeElement.querySelector('.group-toggle')?.getAttribute('aria-pressed')).toBe('true');
        expect(fixture!.nativeElement.querySelector('.section-label')?.textContent?.trim()).toBe('By due date');
        expect(headingLabels()).toEqual(['Today']);
    });

    it('restores the grouping preference after recreating the page (navigation or reload)', async () => {
        freezeClock(localNoon);
        await setup([makeTodo('today', '2026-12-15')]);
        (fixture!.nativeElement.querySelector('.group-toggle') as HTMLButtonElement).click();
        fixture!.detectChanges();
        expect(fixture!.nativeElement.querySelector('.group-toggle')?.getAttribute('aria-pressed')).toBe('true');

        fixture!.destroy();
        fixture = TestBed.createComponent(TodoPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.group-toggle')?.getAttribute('aria-pressed')).toBe('true');
        expect(fixture.nativeElement.querySelector('.section-label')?.textContent?.trim()).toBe('By due date');
        expect(headingLabels()).toEqual(['Today']);
    });

    it('writes the updated grouping preference to local storage on every toggle', async () => {
        freezeClock(localNoon);
        await setup([makeTodo('today', '2026-12-15')]);

        expect(localStorage.getItem(TODO_GROUP_BY_DATE_STORAGE_KEY)).toBeNull();
        const toggle = () => fixture!.nativeElement.querySelector('.group-toggle') as HTMLButtonElement;

        toggle().click();
        fixture!.detectChanges();
        expect(localStorage.getItem(TODO_GROUP_BY_DATE_STORAGE_KEY)).toBe('true');

        toggle().click();
        fixture!.detectChanges();
        expect(localStorage.getItem(TODO_GROUP_BY_DATE_STORAGE_KEY)).toBe('false');
    });

    it('treats a missing stored value as ungrouped without an error', async () => {
        freezeClock(localNoon);
        await setup([makeTodo('today', '2026-12-15')]);

        expect(fixture!.nativeElement.querySelector('.group-toggle')?.getAttribute('aria-pressed')).toBe('false');
        expect(fixture!.nativeElement.querySelectorAll('.due-date-group')).toHaveLength(0);
        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();
    });

    it.each(['yes', 'TRUE', '1', '{}', ''])('treats the unrecognised stored value %j as ungrouped', async (stored) => {
        localStorage.setItem(TODO_GROUP_BY_DATE_STORAGE_KEY, stored);
        freezeClock(localNoon);
        await setup([makeTodo('today', '2026-12-15')]);

        expect(fixture!.nativeElement.querySelector('.group-toggle')?.getAttribute('aria-pressed')).toBe('false');
        expect(fixture!.nativeElement.querySelectorAll('.due-date-group')).toHaveLength(0);
        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();
    });

    it('degrades to ungrouped and session-only toggling when reading storage throws', async () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('storage blocked');
        });
        freezeClock(localNoon);
        await setup([makeTodo('today', '2026-12-15')]);

        expect(fixture!.nativeElement.querySelector('.group-toggle')?.getAttribute('aria-pressed')).toBe('false');
        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();

        (fixture!.nativeElement.querySelector('.group-toggle') as HTMLButtonElement).click();
        fixture!.detectChanges();

        expect(fixture!.nativeElement.querySelector('.group-toggle')?.getAttribute('aria-pressed')).toBe('true');
        expect(headingLabels()).toEqual(['Today']);
        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();
    });

    it('keeps the toggle working for the session when writing storage throws', async () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('quota exceeded');
        });
        freezeClock(localNoon);
        await setup([makeTodo('today', '2026-12-15')]);
        const toggle = () => fixture!.nativeElement.querySelector('.group-toggle') as HTMLButtonElement;

        toggle().click();
        fixture!.detectChanges();

        expect(toggle().getAttribute('aria-pressed')).toBe('true');
        expect(headingLabels()).toEqual(['Today']);
        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();

        toggle().click();
        fixture!.detectChanges();

        expect(toggle().getAttribute('aria-pressed')).toBe('false');
        expect(fixture!.nativeElement.querySelectorAll('.due-date-group')).toHaveLength(0);
        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();
    });

    it('never calls the todo service when toggling grouping', async () => {
        freezeClock(localNoon);
        const { service } = await setup([makeTodo('today', '2026-12-15')]);
        const getTodosCalls = service.getTodos.mock.calls.length;
        const addTodoCalls = service.addTodo.mock.calls.length;
        const toggleTodoCalls = service.toggleTodo.mock.calls.length;
        const toggleFavoriteCalls = service.toggleTodoFavorite.mock.calls.length;

        (fixture!.nativeElement.querySelector('.group-toggle') as HTMLButtonElement).click();
        fixture!.detectChanges();
        (fixture!.nativeElement.querySelector('.group-toggle') as HTMLButtonElement).click();
        fixture!.detectChanges();

        expect(service.getTodos.mock.calls.length).toBe(getTodosCalls);
        expect(service.addTodo.mock.calls.length).toBe(addTodoCalls);
        expect(service.toggleTodo.mock.calls.length).toBe(toggleTodoCalls);
        expect(service.toggleTodoFavorite.mock.calls.length).toBe(toggleFavoriteCalls);
    });

    it('re-labels restored groups across local midnight without touching storage', async () => {
        localStorage.setItem(TODO_GROUP_BY_DATE_STORAGE_KEY, 'true');
        freezeClock(new Date(2026, 11, 15, 23, 59, 59).getTime());
        await setup([
            makeTodo('due-today', '2026-12-15'),
            makeTodo('due-tomorrow', '2026-12-16'),
        ]);
        expect(headingLabels()).toEqual(['Today', 'Tomorrow']);

        vi.advanceTimersByTime(1_000);
        fixture!.detectChanges();

        expect(headingLabels()).toEqual(['Overdue', 'Today']);
        expect(localStorage.getItem(TODO_GROUP_BY_DATE_STORAGE_KEY)).toBe('true');
    });
});

describe('TodoPageComponent calendar navigation', () => {
    let fixture: ComponentFixture<TodoPageComponent> | null = null;

    afterEach(() => {
        fixture?.destroy();
        fixture = null;
        localStorage.clear();
        vi.restoreAllMocks();
        TestBed.resetTestingModule();
    });

    it('navigates to /calendar without options when the calendar button is activated', async () => {
        const navigateByUrl = vi.fn().mockResolvedValue(true);
        const service = {
            getTodos: vi.fn().mockResolvedValue({
                source: 'personal',
                items: [{
                    id: 'todo-1',
                    title: 'Task 1',
                    createdAt: '2026-12-15T10:00:00.000Z',
                    completedAt: null,
                    dueDate: null,
                    favorite: false,
                } satisfies TodoItem],
            }),
            addTodo: vi.fn(),
            toggleTodo: vi.fn(),
            toggleTodoFavorite: vi.fn(),
            syncVersion: signal(0),
        };

        await TestBed.configureTestingModule({
            imports: [TodoPageComponent],
            providers: [
                { provide: TodoService, useValue: service },
                { provide: CompletionCelebrationService, useValue: { play: vi.fn() } },
                { provide: Router, useValue: { navigateByUrl } },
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

        (fixture.nativeElement.querySelector('.calendar-button') as HTMLButtonElement).click();

        expect(navigateByUrl).toHaveBeenCalledWith('/calendar');
        expect(navigateByUrl.mock.calls[0]).toHaveLength(1);
    });
});
