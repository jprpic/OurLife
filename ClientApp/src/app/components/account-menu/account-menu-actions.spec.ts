import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { AccountMenuActionsComponent } from './account-menu-actions';

describe('AccountMenuActionsComponent', () => {
    async function create() {
        await TestBed.configureTestingModule({
            imports: [AccountMenuActionsComponent],
        }).compileComponents();

        const fixture = TestBed.createComponent(AccountMenuActionsComponent);
        fixture.detectChanges();
        return fixture;
    }

    it('renders Refresh data and Reload app and emits their actions', async () => {
        const fixture = await create();
        const host = fixture.nativeElement as HTMLElement;
        const refresh = vi.fn();
        const reload = vi.fn();
        fixture.componentInstance.refresh.subscribe(refresh);
        fixture.componentInstance.reload.subscribe(reload);

        const rows = [...host.querySelectorAll('.menu-row')];
        expect(rows.map((row) => row.textContent?.trim())).toEqual(['Refresh data', 'Reload app']);

        host.querySelector('[data-menu-action="refresh"]')?.dispatchEvent(new MouseEvent('click'));
        host.querySelector('[data-menu-action="reload"]')?.dispatchEvent(new MouseEvent('click'));

        expect(refresh).toHaveBeenCalledOnce();
        expect(reload).toHaveBeenCalledOnce();
    });

    it('reflects busy rows and a refresh error', async () => {
        const fixture = await create();
        fixture.componentRef.setInput('refreshing', true);
        fixture.componentRef.setInput('reloading', true);
        fixture.componentRef.setInput('refreshError', 'Could not connect to Household data.');
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        const refreshRow = host.querySelector<HTMLButtonElement>('[data-menu-action="refresh"]')!;
        const reloadRow = host.querySelector<HTMLButtonElement>('[data-menu-action="reload"]')!;
        expect(refreshRow.disabled).toBe(true);
        expect(refreshRow.textContent).toContain('Refreshing…');
        expect(reloadRow.disabled).toBe(true);
        expect(reloadRow.textContent).toContain('Reloading…');
        expect(host.querySelector('.menu-error[role="alert"]')?.textContent)
            .toBe('Could not connect to Household data.');
    });
});
