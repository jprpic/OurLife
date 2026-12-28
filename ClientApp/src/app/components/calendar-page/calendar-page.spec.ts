import '@angular/compiler';
import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TodoItem } from '../../models/todo.model';
import { routes } from '../../app.routes';
import { ActiveContext, HouseholdContextService } from '../../services/household-context.service';
import { TodoService } from '../../services/todo.service';
import { ScopedDataError } from '../../utils/scoped-data.utils';
import { CalendarPageComponent } from './calendar-page';

describe('CalendarPageComponent', () => {
    let fixture: ComponentFixture<CalendarPageComponent> | null = null;

    const localNoon = new Date(2026, 11, 15, 12, 0, 0).getTime();

    afterEach(() => {
        fixture?.destroy();
        fixture = null;
        vi.restoreAllMocks();
        vi.useRealTimers();
        TestBed.resetTestingModule();
    });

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

    interface SetupOptions {
        todos?: TodoItem[];
        date?: string | null;
        now?: number;
        failLoad?: unknown;
        context?: ActiveContext;
    }

    async function setup(options: SetupOptions = {}) {
        const now = options.now ?? localNoon;
        freezeClock(now);
        const activeContext = signal<ActiveContext>(options.context ?? { kind: 'personal' });
        const syncVersion = signal(0);
        const refreshVersion = signal(0);
        const service = {
            getTodos: options.failLoad !== undefined
                ? vi.fn().mockRejectedValue(options.failLoad)
                : vi.fn().mockResolvedValue({ source: 'personal', items: options.todos ?? [] }),
            syncVersion,
        };
        const router = { navigateByUrl: vi.fn() };
        const date = options.date;
        const queryParams = date == null ? {} : { date };

        await TestBed.configureTestingModule({
            imports: [CalendarPageComponent],
            providers: [
                { provide: TodoService, useValue: service },
                { provide: Router, useValue: router },
                {
                    provide: ActivatedRoute,
                    useValue: { snapshot: { queryParamMap: convertToParamMap(queryParams) } },
                },
                {
                    provide: HouseholdContextService,
                    useValue: {
                        activeContext,
                        memberships: signal([]),
                        selectionStatus: signal('verified'),
                        refreshVersion,
                        reconcileRemovedMembership: vi.fn(),
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(CalendarPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        return { service, router, activeContext, syncVersion, refreshVersion };
    }

    function titleText(): string {
        return fixture!.nativeElement.querySelector('#calendar-month-title')?.textContent?.trim() ?? '';
    }

    function dayButton(fullDateLabel: string): HTMLButtonElement {
        const buttons = Array.from(
            fixture!.nativeElement.querySelectorAll('.calendar-day') as NodeListOf<HTMLButtonElement>,
        );
        const button = buttons.find((candidate) =>
            candidate.getAttribute('aria-label')?.startsWith(`${fullDateLabel},`));
        if (!button) throw new Error(`Day button for ${fullDateLabel} not found`);
        return button;
    }

    function navButton(label: 'Previous month' | 'Next month'): HTMLButtonElement {
        return fixture!.nativeElement
            .querySelector(`.month-nav-button[aria-label="${label}"]`) as HTMLButtonElement;
    }

    function agendaTitles(): string[] {
        return Array.from(
            fixture!.nativeElement.querySelectorAll('.calendar-agenda-title') as NodeListOf<HTMLElement>,
        ).map((element) => element.textContent?.trim() ?? '');
    }

    it('registers /calendar as the calendar page route', () => {
        const calendarRoute = routes.find((route) => route.path === 'calendar');
        expect(calendarRoute?.component).toBe(CalendarPageComponent);
    });

    it('opens on the current local month with today selected and Back returning to the list', async () => {
        const { router } = await setup({ todos: [makeTodo('today', '2026-12-15')] });

        expect(titleText()).toBe('December 2026');
        const weekdays = Array.from(
            fixture!.nativeElement.querySelectorAll('.calendar-weekday') as NodeListOf<HTMLElement>,
        ).map((element) => element.textContent?.trim());
        expect(weekdays).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);

        const today = dayButton('Tuesday, 15 December 2026');
        expect(today.classList.contains('is-today')).toBe(true);
        expect(today.classList.contains('is-selected')).toBe(true);
        expect(today.getAttribute('aria-current')).toBe('date');
        expect(today.getAttribute('aria-pressed')).toBe('true');
        expect(today.classList.contains('is-outside-month')).toBe(false);

        expect(fixture!.nativeElement.querySelector('.calendar-agenda-heading')?.textContent?.trim())
            .toBe('Tuesday, 15 December 2026');

        const back = fixture!.nativeElement.querySelector('.back-button') as HTMLButtonElement;
        expect(back.tagName).toBe('BUTTON');
        expect(back.textContent).toContain('Back');
        expect(back.querySelector('[aria-hidden="true"]')?.textContent).toContain('←');
        back.click();
        expect(router.navigateByUrl).toHaveBeenCalledWith('/todo', { replaceUrl: true });
    });

    it('restores a valid date parameter and its month', async () => {
        await setup({ date: '2026-11-05', todos: [makeTodo('t', '2026-11-05')] });

        expect(titleText()).toBe('November 2026');
        const selected = dayButton('Thursday, 5 November 2026');
        expect(selected.classList.contains('is-selected')).toBe(true);
        expect(selected.getAttribute('aria-pressed')).toBe('true');
    });

    it.each([
        { label: 'missing', date: undefined },
        { label: 'malformed', date: '2026-1-5' },
        { label: 'impossible', date: '2026-02-30' },
        { label: 'empty', date: '' },
    ])('falls back to today for a $label date parameter', async ({ date }) => {
        await setup({ date, todos: [makeTodo('today', '2026-12-15')] });

        expect(titleText()).toBe('December 2026');
        expect(dayButton('Tuesday, 15 December 2026').classList.contains('is-selected')).toBe(true);
    });

    it('renders only weeks overlapping the month and moves the month when an adjacent cell is selected', async () => {
        await setup({ todos: [makeTodo('today', '2026-12-15')] });

        expect(fixture!.nativeElement.querySelectorAll('.calendar-week')).toHaveLength(5);

        const adjacent = dayButton('Monday, 30 November 2026');
        expect(adjacent.classList.contains('is-outside-month')).toBe(true);
        expect(dayButton('Tuesday, 1 December 2026').classList.contains('is-outside-month')).toBe(false);

        adjacent.click();
        fixture!.detectChanges();

        expect(titleText()).toBe('November 2026');
        const selected = dayButton('Monday, 30 November 2026');
        expect(selected.classList.contains('is-selected')).toBe(true);
        expect(selected.classList.contains('is-outside-month')).toBe(false);
    });

    it('moves months with chevrons and clamps the day of month', async () => {
        const jan31 = new Date(2026, 0, 31, 12, 0, 0).getTime();
        await setup({ now: jan31, date: '2026-01-31', todos: [makeTodo('t', '2026-01-31')] });
        expect(titleText()).toBe('January 2026');

        navButton('Next month').click();
        fixture!.detectChanges();

        expect(titleText()).toBe('February 2026');
        expect(dayButton('Saturday, 28 February 2026').classList.contains('is-selected')).toBe(true);

        navButton('Previous month').click();
        fixture!.detectChanges();

        expect(titleText()).toBe('January 2026');
        expect(dayButton('Wednesday, 28 January 2026').classList.contains('is-selected')).toBe(true);
    });

    it('renders one dot per active dated todo on its exact due date and no dots on empty days', async () => {
        await setup({
            todos: [
                makeTodo('today-a', '2026-12-15'),
                makeTodo('today-b', '2026-12-15'),
                makeTodo('future', '2026-12-20'),
                makeTodo('overdue', '2026-12-10'),
                makeTodo('adjacent', '2027-01-02'),
                makeTodo('undated', null),
            ],
        });

        expect(dayButton('Tuesday, 15 December 2026').querySelectorAll('.day-dot')).toHaveLength(2);
        expect(dayButton('Sunday, 20 December 2026').querySelectorAll('.day-dot')).toHaveLength(1);
        expect(dayButton('Saturday, 2 January 2027').querySelectorAll('.day-dot')).toHaveLength(1);
        expect(dayButton('Monday, 14 December 2026').querySelectorAll('.day-dot')).toHaveLength(0);

        const overdueDots = dayButton('Thursday, 10 December 2026').querySelectorAll('.day-dot');
        expect(overdueDots).toHaveLength(1);
        expect(overdueDots[0].classList.contains('overdue')).toBe(true);

        expect(dayButton('Sunday, 20 December 2026').querySelector('.day-dot')?.classList.contains('overdue'))
            .toBe(false);
        expect(fixture!.nativeElement.querySelector('.calendar-agenda')?.textContent).not.toContain('Task undated');
    });

    it('hides settled done todos but keeps a recently completed todo on its due date', async () => {
        await setup({
            todos: [
                makeTodo('settled', '2026-12-15', {
                    title: 'Settled task',
                    completedAt: new Date(localNoon - 10_000).toISOString(),
                }),
                makeTodo('recent', '2026-12-15', {
                    title: 'Recent task',
                    completedAt: new Date(localNoon - 9_000).toISOString(),
                }),
            ],
        });

        expect(dayButton('Tuesday, 15 December 2026').querySelectorAll('.day-dot')).toHaveLength(1);
        expect(agendaTitles()).toEqual(['Recent task']);
    });

    it('selects a day and fills the agenda with that day\'s todos', async () => {
        await setup({
            todos: [
                makeTodo('today', '2026-12-15', { title: 'Today task' }),
                makeTodo('other', '2026-12-20', { title: 'Future task' }),
            ],
        });
        expect(agendaTitles()).toEqual(['Today task']);

        dayButton('Sunday, 20 December 2026').click();
        fixture!.detectChanges();

        expect(dayButton('Sunday, 20 December 2026').classList.contains('is-selected')).toBe(true);
        expect(dayButton('Tuesday, 15 December 2026').classList.contains('is-selected')).toBe(false);
        expect(agendaTitles()).toEqual(['Future task']);
        expect(fixture!.nativeElement.querySelector('#calendar-agenda-heading')?.textContent?.trim())
            .toBe('Sunday, 20 December 2026');
    });

    it('renders the selected-day heading, overdue styling, sorted read-only rows, and indicators', async () => {
        await setup({
            date: '2026-12-10',
            todos: [
                makeTodo('older-favorite', '2026-12-10', {
                    title: 'Older favorite',
                    favorite: true,
                    createdAt: '2026-12-01T10:00:00.000Z',
                }),
                makeTodo('newer-plain', '2026-12-10', {
                    title: 'Newer plain',
                    createdAt: '2026-12-10T10:00:00.000Z',
                    syncStatus: 'failed',
                }),
                makeTodo('newer-favorite', '2026-12-10', {
                    title: 'Newer favorite',
                    favorite: true,
                    createdAt: '2026-12-10T10:00:00.000Z',
                }),
                makeTodo('oldest-plain', '2026-12-10', {
                    title: 'Oldest plain',
                    createdAt: '2026-11-01T10:00:00.000Z',
                }),
            ],
        });

        const heading = fixture!.nativeElement.querySelector('.calendar-agenda-heading') as HTMLElement;
        expect(heading.textContent?.trim()).toBe('Thursday, 10 December 2026');
        expect(heading.classList.contains('overdue')).toBe(true);

        expect(agendaTitles()).toEqual([
            'Newer favorite',
            'Older favorite',
            'Newer plain',
            'Oldest plain',
        ]);

        const rows = Array.from(
            fixture!.nativeElement.querySelectorAll('.calendar-agenda-row') as NodeListOf<HTMLElement>,
        );
        expect(rows).toHaveLength(4);
        expect(rows[0].querySelector('.calendar-favorite-indicator app-todo-control-icon')).not.toBeNull();
        expect(rows[2].querySelector('.calendar-favorite-indicator')).toBeNull();
        expect(rows[2].querySelector('.sync-marker')?.textContent?.trim()).toBe('Unsynced');

        expect(fixture!.nativeElement.querySelector('.calendar-agenda .todo-toggle')).toBeNull();
        expect(fixture!.nativeElement.querySelector('.calendar-agenda .todo-favorite')).toBeNull();
        expect(fixture!.nativeElement.querySelector('.calendar-agenda .todo-due-date')).toBeNull();
    });

    it('shows the quiet empty line for a selected day with nothing due', async () => {
        await setup({ todos: [makeTodo('other', '2026-12-20')] });

        expect(fixture!.nativeElement.querySelector('.calendar-agenda-empty')?.textContent?.trim())
            .toBe('Nothing due this day.');
        expect(fixture!.nativeElement.querySelectorAll('.calendar-agenda-row')).toHaveLength(0);
    });

    it('opens a todo with calendar origin and the selected date on click and keyboard activation', async () => {
        const { router } = await setup({
            date: '2026-12-20',
            todos: [makeTodo('todo-1', '2026-12-20', { title: 'Future task' })],
        });
        const row = fixture!.nativeElement.querySelector('.calendar-agenda-row') as HTMLElement;
        expect(row.getAttribute('role')).toBe('button');
        expect(row.getAttribute('tabindex')).toBe('0');
        expect(row.getAttribute('aria-label')).toBe('Open details for Future task');

        row.click();
        expect(router.navigateByUrl).toHaveBeenLastCalledWith('/todo/todo-1?from=calendar&date=2026-12-20');

        row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(router.navigateByUrl).toHaveBeenCalledTimes(2);

        row.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        expect(router.navigateByUrl).toHaveBeenCalledTimes(3);
        expect(router.navigateByUrl).toHaveBeenLastCalledWith('/todo/todo-1?from=calendar&date=2026-12-20');
    });

    it.each([
        { label: 'an empty list', todos: [] },
        { label: 'only undated active todos', todos: [makeTodo('undated', null)] },
        {
            label: 'only settled dated todos',
            todos: [makeTodo('done', '2026-12-15', { completedAt: new Date(localNoon - 20_000).toISOString() })],
        },
    ])('renders the empty state for $label while keeping Back and month navigation', async ({ todos }) => {
        await setup({ todos });

        expect(fixture!.nativeElement.querySelector('.calendar-grid-region')).toBeNull();
        expect(fixture!.nativeElement.querySelector('.calendar-agenda')).toBeNull();
        const empty = fixture!.nativeElement.querySelector('.empty-state') as HTMLElement;
        expect(empty).not.toBeNull();
        expect(empty.querySelector('.empty-mark')).not.toBeNull();
        expect(empty.textContent).toContain('No due dates yet.');
        expect(empty.textContent).toContain('Give a todo a due date to see it on the calendar.');
        expect(fixture!.nativeElement.querySelector('.back-button')).not.toBeNull();
        expect(fixture!.nativeElement.querySelector('.month-navigation')).not.toBeNull();
    });

    it('exposes day labels, current-date and selected state, and labelled regions', async () => {
        await setup({
            todos: [
                makeTodo('a', '2026-12-15'),
                makeTodo('b', '2026-12-16'),
            ],
        });

        expect(dayButton('Tuesday, 15 December 2026').getAttribute('aria-label'))
            .toBe('Tuesday, 15 December 2026, 1 todo due');
        expect(dayButton('Wednesday, 16 December 2026').getAttribute('aria-label'))
            .toBe('Wednesday, 16 December 2026, 1 todo due');
        expect(dayButton('Monday, 14 December 2026').getAttribute('aria-label'))
            .toBe('Monday, 14 December 2026, 0 todos due');

        expect(dayButton('Tuesday, 15 December 2026').getAttribute('aria-current')).toBe('date');
        expect(dayButton('Wednesday, 16 December 2026').getAttribute('aria-current')).toBeNull();
        expect(dayButton('Tuesday, 15 December 2026').getAttribute('aria-pressed')).toBe('true');
        expect(dayButton('Wednesday, 16 December 2026').getAttribute('aria-pressed')).toBe('false');

        const region = fixture!.nativeElement.querySelector('.calendar-grid-region') as HTMLElement;
        expect(region.getAttribute('role')).toBe('region');
        expect(region.getAttribute('aria-labelledby')).toBe('calendar-month-title');
        expect(fixture!.nativeElement.querySelector('#calendar-month-title')).not.toBeNull();

        const nav = fixture!.nativeElement.querySelector('.month-navigation') as HTMLElement;
        expect(nav.tagName).toBe('NAV');
        expect(nav.getAttribute('aria-label')).toBe('Month navigation');

        const agenda = fixture!.nativeElement.querySelector('.calendar-agenda') as HTMLElement;
        expect(agenda.getAttribute('aria-labelledby')).toBe('calendar-agenda-heading');
        expect(fixture!.nativeElement.querySelector('#calendar-agenda-heading')).not.toBeNull();

        expect(navButton('Previous month').tagName).toBe('BUTTON');
        expect(navButton('Next month').tagName).toBe('BUTTON');
        expect((fixture!.nativeElement.querySelector('.back-button') as HTMLElement).tagName).toBe('BUTTON');
        for (const button of Array.from(
            fixture!.nativeElement.querySelectorAll('.calendar-day') as NodeListOf<HTMLButtonElement>,
        )) {
            expect(button.tagName).toBe('BUTTON');
        }
    });

    it('reloads todos when the active context changes while keeping the selected day', async () => {
        const { service, activeContext } = await setup({
            date: '2026-12-20',
            todos: [makeTodo('personal', '2026-12-20', { title: 'Personal task' })],
        });
        expect(agendaTitles()).toEqual(['Personal task']);

        service.getTodos.mockResolvedValue({
            source: 'local',
            items: [makeTodo('household', '2026-12-20', { title: 'Household task' })],
        });
        activeContext.set({ kind: 'household', id: 'household-1', name: 'Home' });
        TestBed.tick();
        fixture!.detectChanges();
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(service.getTodos).toHaveBeenCalledTimes(2);
        expect(titleText()).toBe('December 2026');
        expect(dayButton('Sunday, 20 December 2026').classList.contains('is-selected')).toBe(true);
        expect(agendaTitles()).toEqual(['Household task']);
    });

    it('does not reload or show loading when the active Household is renamed', async () => {
        const { service, activeContext } = await setup({
            context: { kind: 'household', id: 'household-1', name: 'Family' },
            date: '2026-12-20',
            todos: [makeTodo('keep', '2026-12-20', { title: 'Keep me' })],
        });
        expect(agendaTitles()).toEqual(['Keep me']);
        expect(service.getTodos).toHaveBeenCalledTimes(1);

        activeContext.set({ kind: 'household', id: 'household-1', name: 'Renamed' });
        TestBed.tick();
        fixture!.detectChanges();
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(service.getTodos).toHaveBeenCalledTimes(1);
        expect(fixture!.nativeElement.textContent).not.toContain('Loading calendar');
        expect(agendaTitles()).toEqual(['Keep me']);
    });

    it('reloads and shows loading when switching to a different Household', async () => {
        const { service, activeContext } = await setup({
            context: { kind: 'household', id: 'household-1', name: 'Family' },
            date: '2026-12-20',
            todos: [makeTodo('keep', '2026-12-20', { title: 'Keep me' })],
        });
        let resolveTodos!: (value: { source: string; items: TodoItem[] }) => void;
        service.getTodos.mockReturnValueOnce(new Promise((resolve) => {
            resolveTodos = resolve;
        }));

        activeContext.set({ kind: 'household', id: 'household-2', name: 'Other' });
        TestBed.tick();
        fixture!.detectChanges();

        expect(service.getTodos).toHaveBeenCalledTimes(2);
        expect(fixture!.nativeElement.textContent).toContain('Loading calendar');

        resolveTodos({
            source: 'local',
            items: [makeTodo('other', '2026-12-20', { title: 'Other task' })],
        });
        await fixture!.whenStable();
        fixture!.detectChanges();
        expect(agendaTitles()).toEqual(['Other task']);
    });

    it('refreshes sync markers on sync version changes without reordering or changing selection', async () => {
        const { service, syncVersion } = await setup({
            date: '2026-12-20',
            todos: [
                makeTodo('first', '2026-12-20', {
                    title: 'First',
                    favorite: true,
                    createdAt: '2026-12-10T10:00:00.000Z',
                }),
                makeTodo('second', '2026-12-20', {
                    title: 'Second',
                    createdAt: '2026-12-09T10:00:00.000Z',
                }),
            ],
        });
        expect(agendaTitles()).toEqual(['First', 'Second']);
        expect(fixture!.nativeElement.querySelector('.sync-marker')).toBeNull();

        service.getTodos.mockResolvedValue({
            source: 'local',
            items: [
                makeTodo('second', '2026-12-20', {
                    title: 'Second',
                    createdAt: '2026-12-09T10:00:00.000Z',
                    syncStatus: 'failed',
                }),
                makeTodo('first', '2026-12-20', {
                    title: 'First',
                    favorite: true,
                    createdAt: '2026-12-10T10:00:00.000Z',
                    syncStatus: 'failed',
                }),
            ],
        });
        syncVersion.set(1);
        TestBed.tick();
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(agendaTitles()).toEqual(['First', 'Second']);
        expect(dayButton('Sunday, 20 December 2026').classList.contains('is-selected')).toBe(true);
        expect(fixture!.nativeElement.querySelectorAll('.sync-marker')).toHaveLength(2);
    });

    it('keeps the visible todos and selection when a sync refresh fails', async () => {
        const { service, syncVersion } = await setup({
            date: '2026-12-20',
            todos: [makeTodo('keep', '2026-12-20', { title: 'Keep me' })],
        });
        expect(agendaTitles()).toEqual(['Keep me']);

        service.getTodos.mockRejectedValue(new Error('sync failed'));
        syncVersion.set(1);
        TestBed.tick();
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();
        expect(agendaTitles()).toEqual(['Keep me']);
        expect(dayButton('Sunday, 20 December 2026').classList.contains('is-selected')).toBe(true);
    });

    it('rolls today and overdue styling across local midnight without reloading', async () => {
        const beforeMidnight = new Date(2026, 11, 15, 23, 59, 59).getTime();
        const { service } = await setup({
            now: beforeMidnight,
            todos: [makeTodo('due', '2026-12-15', { title: 'Due today' })],
        });
        const initialCalls = service.getTodos.mock.calls.length;

        const dec15 = dayButton('Tuesday, 15 December 2026');
        expect(dec15.classList.contains('is-today')).toBe(true);
        expect(dec15.getAttribute('aria-current')).toBe('date');
        expect(dec15.querySelector('.day-dot')?.classList.contains('overdue')).toBe(false);
        expect(fixture!.nativeElement.querySelector('.calendar-agenda-heading')?.classList.contains('overdue'))
            .toBe(false);

        vi.advanceTimersByTime(1_000);
        fixture!.detectChanges();

        const dec15After = dayButton('Tuesday, 15 December 2026');
        expect(dec15After.classList.contains('is-today')).toBe(false);
        expect(dec15After.getAttribute('aria-current')).toBeNull();
        expect(dec15After.querySelector('.day-dot')?.classList.contains('overdue')).toBe(true);
        expect(dayButton('Wednesday, 16 December 2026').classList.contains('is-today')).toBe(true);
        expect(fixture!.nativeElement.querySelector('.calendar-agenda-heading')?.classList.contains('overdue'))
            .toBe(true);
        expect(service.getTodos.mock.calls.length).toBe(initialCalls);
    });

    it('drops a just-completed todo once the clock crosses the completion window', async () => {
        await setup({
            todos: [
                makeTodo('recent', '2026-12-15', {
                    title: 'Nearly done',
                    completedAt: new Date(localNoon - 9_000).toISOString(),
                }),
                makeTodo('future', '2026-12-20', { title: 'Later task' }),
            ],
        });
        expect(dayButton('Tuesday, 15 December 2026').querySelectorAll('.day-dot')).toHaveLength(1);
        expect(agendaTitles()).toEqual(['Nearly done']);

        vi.advanceTimersByTime(1_000);
        fixture!.detectChanges();

        expect(dayButton('Tuesday, 15 December 2026').querySelectorAll('.day-dot')).toHaveLength(0);
        expect(dayButton('Sunday, 20 December 2026').querySelectorAll('.day-dot')).toHaveLength(1);
        expect(agendaTitles()).toEqual([]);
        expect(fixture!.nativeElement.querySelector('.calendar-agenda-empty')?.textContent?.trim())
            .toBe('Nothing due this day.');
    });

    it('renders the error alert and empty state when loading fails', async () => {
        await setup({ failLoad: new Error('network down') });

        expect(fixture!.nativeElement.querySelector('.todo-error')?.textContent?.trim())
            .toBe('Could not connect to Household data.');
        expect(fixture!.nativeElement.querySelector('.empty-state')).not.toBeNull();
        expect(fixture!.nativeElement.querySelector('.calendar-grid-region')).toBeNull();
    });

    it('shows the unavailable membership error when the context rejects the load', async () => {
        await setup({ failLoad: new ScopedDataError('unavailable-membership') });

        expect(fixture!.nativeElement.querySelector('.todo-error')?.textContent?.trim())
            .toBe('This Household membership is no longer available.');
    });

    it('renders new, renamed, completed, and deleted Household todos in the grid and agenda after a refresh', async () => {
        const keep = makeTodo('keep', '2026-12-20', { title: 'Keep me', createdAt: '2026-12-04T10:00:00.000Z' });
        const rename = makeTodo('rename', '2026-12-20', { title: 'Rename me', createdAt: '2026-12-03T10:00:00.000Z' });
        const complete = makeTodo('complete', '2026-12-20', { title: 'Complete me', createdAt: '2026-12-02T10:00:00.000Z' });
        const remove = makeTodo('remove', '2026-12-20', { title: 'Delete me', createdAt: '2026-12-01T10:00:00.000Z' });
        const { service, refreshVersion } = await setup({
            date: '2026-12-20',
            todos: [keep, rename, complete, remove],
        });
        expect(agendaTitles()).toEqual(['Keep me', 'Rename me', 'Complete me', 'Delete me']);
        expect(dayButton('Sunday, 20 December 2026').getAttribute('aria-label'))
            .toBe('Sunday, 20 December 2026, 4 todos due');

        let resolveRefresh!: (value: { source: string; items: TodoItem[] }) => void;
        service.getTodos.mockReturnValueOnce(new Promise((resolve) => {
            resolveRefresh = resolve;
        }));
        refreshVersion.update((version) => version + 1);
        TestBed.tick();
        fixture!.detectChanges();

        expect(fixture!.nativeElement.textContent).not.toContain('Loading calendar');
        expect(agendaTitles()).toEqual(['Keep me', 'Rename me', 'Complete me', 'Delete me']);

        resolveRefresh({
            source: 'local',
            items: [
                keep,
                { ...rename, title: 'Renamed task' },
                { ...complete, completedAt: '2026-11-01T00:00:00.000Z' },
                makeTodo('new', '2026-12-20', { title: 'New task', createdAt: '2026-12-05T10:00:00.000Z' }),
            ],
        });
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();
        expect(fixture!.nativeElement.querySelector('.empty-state')).toBeNull();
        expect(agendaTitles()).toEqual(['New task', 'Keep me', 'Renamed task']);
        expect(dayButton('Sunday, 20 December 2026').classList.contains('is-selected')).toBe(true);
        expect(dayButton('Sunday, 20 December 2026').getAttribute('aria-label'))
            .toBe('Sunday, 20 December 2026, 3 todos due');
        expect(titleText()).toBe('December 2026');
        expect(fixture!.nativeElement.textContent).not.toContain('Delete me');
        expect(fixture!.nativeElement.textContent).not.toContain('Complete me');
    });

    it('leaves the grid, order, and selected day untouched when a refresh brings no changes', async () => {
        const first = makeTodo('first', '2026-12-20', { title: 'First', createdAt: '2026-12-04T10:00:00.000Z' });
        const second = makeTodo('second', '2026-12-20', { title: 'Second', createdAt: '2026-12-03T10:00:00.000Z' });
        const { service, refreshVersion } = await setup({ date: '2026-12-20', todos: [first, second] });
        expect(agendaTitles()).toEqual(['First', 'Second']);

        dayButton('Saturday, 19 December 2026').click();
        fixture!.detectChanges();
        expect(dayButton('Saturday, 19 December 2026').classList.contains('is-selected')).toBe(true);

        service.getTodos.mockResolvedValue({ source: 'local', items: [second, first] });
        refreshVersion.update((version) => version + 1);
        TestBed.tick();
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();
        expect(dayButton('Saturday, 19 December 2026').classList.contains('is-selected')).toBe(true);
        expect(fixture!.nativeElement.querySelector('.calendar-agenda-empty')?.textContent?.trim())
            .toBe('Nothing due this day.');
        expect(dayButton('Sunday, 20 December 2026').querySelectorAll('.day-dot')).toHaveLength(2);
    });

    it('keeps the visible grid and selected day when a refresh fails', async () => {
        const { service, refreshVersion } = await setup({
            date: '2026-12-20',
            todos: [makeTodo('keep', '2026-12-20', { title: 'Keep me' })],
        });
        expect(agendaTitles()).toEqual(['Keep me']);

        service.getTodos.mockRejectedValue(new Error('offline'));
        refreshVersion.update((version) => version + 1);
        TestBed.tick();
        await fixture!.whenStable();
        fixture!.detectChanges();

        expect(fixture!.nativeElement.querySelector('.todo-error')).toBeNull();
        expect(agendaTitles()).toEqual(['Keep me']);
        expect(dayButton('Sunday, 20 December 2026').classList.contains('is-selected')).toBe(true);
    });

    it('shows a loading state instead of the empty state while the first read is pending', async () => {
        let resolveTodos!: (value: { source: string; items: TodoItem[] }) => void;
        const service = {
            getTodos: vi.fn(() => new Promise((resolve) => {
                resolveTodos = resolve;
            })),
            syncVersion: signal(0),
        };

        await TestBed.configureTestingModule({
            imports: [CalendarPageComponent],
            providers: [
                { provide: TodoService, useValue: service },
                { provide: Router, useValue: { navigateByUrl: vi.fn() } },
                {
                    provide: ActivatedRoute,
                    useValue: { snapshot: { queryParamMap: convertToParamMap({}) } },
                },
                {
                    provide: HouseholdContextService,
                    useValue: {
                        activeContext: signal({ kind: 'personal' }),
                        memberships: signal([]),
                        selectionStatus: signal('verified'),
                        refreshVersion: signal(0),
                        reconcileRemovedMembership: vi.fn(),
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(CalendarPageComponent);
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain('Loading calendar');
        expect(fixture.nativeElement.textContent).not.toContain('No due dates yet');

        resolveTodos({ source: 'personal', items: [] });
        await vi.waitFor(() => expect(fixture!.nativeElement.textContent).toContain('No due dates yet'));
        expect(fixture.nativeElement.textContent).not.toContain('Loading calendar');
    });
});
