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

    async function render(items: TodoItem[], now: number = localNoon, grouped = false): Promise<void> {
        await TestBed.configureTestingModule({ imports: [TodoListComponent] }).compileComponents();
        fixture = TestBed.createComponent(TodoListComponent);
        fixture.componentRef.setInput('todos', items);
        fixture.componentRef.setInput('now', now);
        fixture.componentRef.setInput('grouped', grouped);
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

    it('renders the Group by due date toggle before the count, unpressed by default, even with an empty list', async () => {
        await render([]);

        const toggle = fixture.nativeElement.querySelector('.section-actions .group-toggle') as HTMLButtonElement;
        const count = fixture.nativeElement.querySelector('.section-actions .count') as HTMLElement;
        expect(toggle?.textContent?.trim()).toBe('Group by due date');
        expect(toggle.getAttribute('aria-pressed')).toBe('false');
        expect(toggle.nextElementSibling).toBe(count);
        expect(fixture.nativeElement.querySelector('.empty-state')).not.toBeNull();
    });

    it('emits the next grouping state when the toggle is clicked', async () => {
        await render([todo]);
        const spy = vi.fn();
        fixture.componentInstance.groupingToggled.subscribe(spy);

        (fixture.nativeElement.querySelector('.group-toggle') as HTMLButtonElement).click();
        expect(spy).toHaveBeenLastCalledWith(true);

        fixture.componentRef.setInput('grouped', true);
        fixture.detectChanges();
        (fixture.nativeElement.querySelector('.group-toggle') as HTMLButtonElement).click();
        expect(spy).toHaveBeenLastCalledWith(false);
    });

    it('swaps the section label between Today and By due date while keeping the heading and count', async () => {
        await render([todo, { ...todo, id: 'todo-2' }]);
        expect(fixture.nativeElement.querySelector('.section-label')?.textContent?.trim()).toBe('Today');
        expect(fixture.nativeElement.querySelector('#active-heading')?.textContent?.trim()).toBe('On the list');
        expect(fixture.nativeElement.querySelector('.count')?.textContent?.trim()).toBe('2');

        fixture.componentRef.setInput('grouped', true);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.section-label')?.textContent?.trim()).toBe('By due date');
        expect(fixture.nativeElement.querySelector('#active-heading')?.textContent?.trim()).toBe('On the list');
        expect(fixture.nativeElement.querySelector('.count')?.textContent?.trim()).toBe('2');
    });

    it('renders accessible due-date group sections with headings in order and no per-group counts', async () => {
        await render([
            { ...todo, id: 'overdue', dueDate: '2026-12-14' },
            { ...todo, id: 'today', dueDate: '2026-12-15' },
            { ...todo, id: 'tomorrow', dueDate: '2026-12-16' },
            { ...todo, id: 'later', dueDate: '2026-12-17' },
            { ...todo, id: 'undated', dueDate: null },
        ], localNoon, true);

        const sections = Array.from(
            fixture.nativeElement.querySelectorAll('.due-date-group') as NodeListOf<HTMLElement>,
        );
        expect(sections.map((section) => section.querySelector('h3')?.textContent?.trim())).toEqual([
            'Overdue',
            'Today',
            'Tomorrow',
            'Thursday',
            'No due date',
        ]);
        expect(sections).toHaveLength(5);
        for (const section of sections) {
            const heading = section.querySelector('h3') as HTMLElement;
            expect(heading.tagName).toBe('H3');
            expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
            expect(section.querySelectorAll('ul.todo-list')).toHaveLength(1);
            expect(section.querySelector('.count')).toBeNull();
            expect(getComputedStyle(heading).position).not.toBe('sticky');
        }
        expect(fixture.nativeElement.querySelector('h2#active-heading')?.textContent?.trim()).toBe('On the list');
    });

    it('shows due labels and overdue styling only in the overdue group while grouped', async () => {
        await render([
            { ...todo, id: 'overdue', title: 'Overdue task', dueDate: '2026-12-14' },
            { ...todo, id: 'today', title: 'Today task', dueDate: '2026-12-15' },
            { ...todo, id: 'undated', title: 'Undated task', dueDate: null },
        ], localNoon, true);

        const sections = Array.from(
            fixture.nativeElement.querySelectorAll('.due-date-group') as NodeListOf<HTMLElement>,
        );
        const overdueSection = sections.find((section) => section.querySelector('h3')?.textContent?.trim() === 'Overdue')!;
        const overdueLabel = overdueSection.querySelector('.todo-due-date') as HTMLElement;
        expect(overdueLabel.textContent?.trim()).toBe('14-12-2026');
        expect(overdueLabel.classList.contains('overdue')).toBe(true);

        for (const section of sections.filter((candidate) => candidate !== overdueSection)) {
            expect(section.querySelector('.todo-due-date')).toBeNull();
        }
    });

    it('renders the existing empty state and no group sections while grouped with an empty list', async () => {
        await render([], localNoon, true);

        expect(fixture.nativeElement.querySelector('.empty-state')).not.toBeNull();
        expect(fixture.nativeElement.querySelectorAll('.due-date-group')).toHaveLength(0);
        expect(fixture.nativeElement.querySelector('.group-toggle')).not.toBeNull();
    });

    it('keeps row interactions identical inside grouped lists', async () => {
        await render([
            { ...todo, id: 'overdue', title: 'Overdue task', dueDate: '2026-12-14' },
            { ...todo, id: 'today', title: 'Today task', dueDate: '2026-12-15' },
        ], localNoon, true);
        const selectedSpy = vi.fn();
        const toggledSpy = vi.fn();
        const favoriteSpy = vi.fn();
        fixture.componentInstance.todoSelected.subscribe(selectedSpy);
        fixture.componentInstance.todoToggled.subscribe(toggledSpy);
        fixture.componentInstance.todoFavoriteToggled.subscribe(favoriteSpy);

        const todaySection = Array.from(
            fixture.nativeElement.querySelectorAll('.due-date-group') as NodeListOf<HTMLElement>,
        ).find((section) => section.querySelector('h3')?.textContent?.trim() === 'Today')!;
        const row = todaySection.querySelector('.todo-row') as HTMLElement;
        (row.querySelector('.todo-toggle') as HTMLButtonElement).click();
        (row.querySelector('.todo-favorite') as HTMLButtonElement).click();
        row.click();

        expect(toggledSpy).toHaveBeenCalledWith('today');
        expect(favoriteSpy).toHaveBeenCalledWith('today');
        expect(selectedSpy).toHaveBeenCalledWith('today');
    });

    it('re-groups and re-labels when now advances across local midnight while grouped', async () => {
        await render([
            { ...todo, id: 'due-today', dueDate: '2026-12-15' },
            { ...todo, id: 'due-tomorrow', dueDate: '2026-12-16' },
        ], localNoon, true);
        const headings = () => Array.from(
            fixture.nativeElement.querySelectorAll('.due-date-group h3') as NodeListOf<HTMLElement>,
        ).map((heading) => heading.textContent?.trim());
        expect(headings()).toEqual(['Today', 'Tomorrow']);

        fixture.componentRef.setInput('now', new Date(2026, 11, 16, 0, 0, 1).getTime());
        fixture.detectChanges();

        expect(headings()).toEqual(['Overdue', 'Today']);
    });

    describe('calendar button', () => {
        function calendarButton(): HTMLButtonElement {
            return fixture.nativeElement.querySelector('.calendar-button') as HTMLButtonElement;
        }

        it('renders immediately right of the active heading as a circular icon-only button named Open calendar', async () => {
            await render([todo]);

            const heading = fixture.nativeElement.querySelector('#active-heading') as HTMLElement;
            const button = calendarButton();
            expect(heading?.textContent?.trim()).toBe('On the list');
            expect(heading.nextElementSibling).toBe(button);
            expect(button.tagName).toBe('BUTTON');
            expect(button.getAttribute('type')).toBe('button');
            expect(button.getAttribute('aria-label')).toBe('Open calendar');
            expect(button.textContent?.trim()).toBe('');
            expect(button.getAttribute('aria-pressed')).toBeNull();
            const svg = button.querySelector('svg') as SVGElement;
            expect(svg.getAttribute('aria-hidden')).toBe('true');
            expect(svg.getAttribute('focusable')).toBe('false');
        });

        it('renders in flat mode, grouped mode, and with an empty list', async () => {
            await render([todo]);
            expect(calendarButton()).not.toBeNull();

            fixture.componentRef.setInput('grouped', true);
            fixture.detectChanges();
            expect(calendarButton()).not.toBeNull();

            fixture.componentRef.setInput('todos', []);
            fixture.detectChanges();
            expect(calendarButton()).not.toBeNull();
            expect(fixture.nativeElement.querySelector('.empty-state')).not.toBeNull();
            expect(calendarButton().getAttribute('aria-pressed')).toBeNull();
        });

        it('emits calendarOpened once without changing grouping state or emitting groupingToggled', async () => {
            await render([todo]);
            const calendarSpy = vi.fn();
            const groupingSpy = vi.fn();
            fixture.componentInstance.calendarOpened.subscribe(calendarSpy);
            fixture.componentInstance.groupingToggled.subscribe(groupingSpy);

            calendarButton().click();

            expect(calendarSpy).toHaveBeenCalledTimes(1);
            expect(groupingSpy).not.toHaveBeenCalled();
            expect(calendarButton().getAttribute('aria-pressed')).toBeNull();
        });
    });
});
