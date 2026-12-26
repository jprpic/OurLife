import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SyncStatusComponent } from './sync-status';

describe('SyncStatusComponent', () => {
    let fixture: ComponentFixture<SyncStatusComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({ imports: [SyncStatusComponent] }).compileComponents();
        fixture = TestBed.createComponent(SyncStatusComponent);
        fixture.componentRef.setInput('entityType', 'todo');
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    function stubOnline(online: boolean): void {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
    }

    it('renders a calm marker for a failed record', () => {
        fixture.componentRef.setInput('state', 'failed');
        fixture.detectChanges();

        const marker = fixture.nativeElement.querySelector('.sync-marker') as HTMLElement;
        expect(marker.textContent?.trim()).toBe('Unsynced');
        expect(marker.getAttribute('aria-label')).toContain('Not synced yet');
    });

    it('renders nothing for a synced record', () => {
        fixture.componentRef.setInput('state', 'synced');
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.sync-marker')).toBeNull();
        expect(fixture.nativeElement.querySelector('.sync-detail')).toBeNull();
    });

    it('renders nothing for Personal records without sync state', () => {
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent?.trim()).toBe('');
    });

    it('does not render while pending online, so fast saves never flash a marker', () => {
        stubOnline(true);
        fixture.componentRef.setInput('state', 'pending');
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.sync-marker')).toBeNull();
    });

    it('renders a marker with the offline message while pending offline', () => {
        stubOnline(false);
        fixture.componentRef.setInput('state', 'pending');
        fixture.detectChanges();

        const marker = fixture.nativeElement.querySelector('.sync-marker') as HTMLElement;
        expect(marker.getAttribute('aria-label')).toBe('Offline. Changes are saved on this device.');
    });

    it('renders the detail block with pending field labels', () => {
        fixture.componentRef.setInput('state', 'failed');
        fixture.componentRef.setInput('mode', 'detail');
        fixture.componentRef.setInput('pendingFields', ['title', 'note']);
        fixture.detectChanges();

        const detail = fixture.nativeElement.querySelector('.sync-detail') as HTMLElement;
        expect(detail.textContent).toContain('Not synced yet');
        expect(detail.textContent).toContain('Pending: Title, Description');
        expect(fixture.nativeElement.querySelector('.sync-marker')).toBeNull();
    });

    it('hides the detail block once the record is acknowledged', () => {
        stubOnline(true);
        fixture.componentRef.setInput('state', 'pending');
        fixture.componentRef.setInput('mode', 'detail');
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.sync-detail')).toBeNull();

        fixture.componentRef.setInput('state', 'synced');
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.sync-detail')).toBeNull();
    });
});
