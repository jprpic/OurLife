import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_VERSION_LOADER } from '../../services/app-version.service';
import type { AppVersionInfo } from '../../utils/app-version.utils';
import { AccountMenuActionsComponent } from './account-menu-actions';

describe('AccountMenuActionsComponent', () => {
    let versionLoader: ReturnType<typeof vi.fn<() => Promise<AppVersionInfo | null>>>;

    beforeEach(() => {
        versionLoader = vi.fn(async () => null);
    });

    async function create() {
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [AccountMenuActionsComponent],
            providers: [{ provide: APP_VERSION_LOADER, useValue: versionLoader }],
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

    it('shows the running app version under Reload app when one is available', async () => {
        versionLoader.mockResolvedValueOnce({ version: '1.0.0' });
        const fixture = await create();
        const host = fixture.nativeElement as HTMLElement;

        await vi.waitFor(() => {
            fixture.detectChanges();
            expect(host.querySelector('.menu-version')).not.toBeNull();
        });

        const label = host.querySelector('.menu-version')!;
        expect(label.textContent).toBe('v1.0.0');
        const reloadRow = host.querySelector<HTMLButtonElement>('[data-menu-action="reload"]')!;
        expect(reloadRow.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('hides the app version label when no version is readable', async () => {
        const fixture = await create();
        await fixture.whenStable();
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        expect(host.querySelector('.menu-version')).toBeNull();
    });
});
