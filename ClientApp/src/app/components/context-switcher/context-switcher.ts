import { Component, DestroyRef, ElementRef, NgZone, OnInit, inject, signal, viewChild } from '@angular/core';

import {
    HouseholdContextService,
    HouseholdMembership,
} from '../../services/household-context.service';
import { CreateHouseholdComponent } from '../create-household/create-household';
import { HouseholdManagementComponent } from '../household-management/household-management';

@Component({
    selector: 'app-context-switcher',
    imports: [CreateHouseholdComponent, HouseholdManagementComponent],
    templateUrl: './context-switcher.html',
    styleUrl: './context-switcher.css',
})
export class ContextSwitcherComponent implements OnInit {
    protected readonly context = inject(HouseholdContextService);
    private readonly zone = inject(NgZone);
    protected readonly open = signal(false);
    protected selectionError: 'unavailable' | 'persistence-failure' | null = null;
    protected readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
    protected readonly creating = signal(false);
    protected readonly managing = signal<string | null>(null);

    constructor() {
        inject(DestroyRef).onDestroy(() => {
            document.removeEventListener('keydown', this.onKeyDown);
        });
    }

    ngOnInit(): void {
        if (new URLSearchParams(window.location.search).has('create-household')) {
            this.open.set(true);
            this.creating.set(true);
            document.addEventListener('keydown', this.onKeyDown);
            queueMicrotask(() => {
                document.querySelector<HTMLButtonElement>('[data-context-sheet-close]')?.focus();
            });
        }
    }

    protected openSheet(): void {
        this.open.set(true);
        this.selectionError = null;
        void this.context.refreshMemberships();
        document.addEventListener('keydown', this.onKeyDown);
        queueMicrotask(() => {
            document.querySelector<HTMLButtonElement>('[data-context-sheet-close]')?.focus();
        });
    }

    protected closeSheet(): void {
        this.open.set(false);
        this.creating.set(false);
        this.managing.set(null);
        document.removeEventListener('keydown', this.onKeyDown);
        queueMicrotask(() => this.trigger()?.nativeElement.focus());
    }

    protected async selectPersonal(): Promise<void> {
        await this.select({ kind: 'personal' });
    }

    protected async selectHousehold(membership: HouseholdMembership): Promise<void> {
        await this.select({ kind: 'household', id: membership.id });
    }

    protected activeLabel(): string {
        const active = this.context.activeContext();
        return active.kind === 'personal' ? 'Personal' : active.name;
    }

    protected isActiveHousehold(id: string): boolean {
        const active = this.context.activeContext();
        return active.kind === 'household' && active.id === id;
    }

    private async select(request: { kind: 'personal' } | { kind: 'household'; id: string }): Promise<void> {
        const result = await this.context.selectContext(request);
        if (result === 'selected') {
            this.selectionError = null;
            this.closeSheet();
            return;
        }
        this.selectionError = result;
    }

    private readonly onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
            this.zone.run(() => this.closeSheet());
        }
    };
}
