import { Directive, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';

import { AppUpdateService } from '../../services/app-update.service';
import { AuthService } from '../../services/auth.service';
import { HouseholdContextService } from '../../services/household-context.service';

/**
 * Behaviour shared by the development and production account menus: menu open/close,
 * Google sign-in/sign-out, and the Refresh data / Reload app actions. The two builds
 * differ only in the account section (local password sign-in is development-only), so
 * both components extend this class and render the shared actions component.
 */
@Directive()
export abstract class AccountMenuBaseComponent {
    protected readonly auth = inject(AuthService);
    protected readonly busy = signal(false);
    protected readonly errorMessage = signal('');
    protected readonly open = signal(false);
    protected readonly refreshing = signal(false);
    protected readonly refreshError = signal('');
    protected readonly reloading = signal(false);
    private readonly updates = inject(AppUpdateService);
    private readonly context = inject(HouseholdContextService);
    private readonly host = inject(ElementRef<HTMLElement>);
    private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');

    protected toggleMenu(): void {
        this.open.update((open) => !open);
        this.errorMessage.set('');
        this.refreshError.set('');
    }

    protected async refreshData(): Promise<void> {
        if (this.refreshing()) return;

        this.refreshing.set(true);
        this.refreshError.set('');
        try {
            await this.context.refreshData();
            this.refreshError.set(this.context.error() ?? '');
        } catch {
            this.refreshError.set('Could not connect to Household data.');
        } finally {
            this.refreshing.set(false);
        }
    }

    protected async reloadApp(): Promise<void> {
        if (this.reloading()) return;

        this.reloading.set(true);
        try {
            await this.updates.reloadApp();
        } finally {
            this.reloading.set(false);
        }
    }

    protected async signInWithGoogle(): Promise<void> {
        await this.performAuthAction(() => this.auth.signInWithGoogle('/todo'));
    }

    protected async signOut(): Promise<void> {
        await this.performAuthAction(() => this.auth.signOut());
        if (!this.errorMessage()) {
            this.closeMenu(true);
        }
    }

    @HostListener('document:click', ['$event'])
    protected closeOnOutsideClick(event: MouseEvent): void {
        if (event.target instanceof Node && !this.host.nativeElement.contains(event.target)) {
            this.closeMenu();
        }
    }

    @HostListener('document:keydown.escape')
    protected closeOnEscape(): void {
        this.closeMenu(true);
    }

    private closeMenu(restoreFocus = false): void {
        if (!this.open()) return;

        this.open.set(false);
        if (restoreFocus) {
            queueMicrotask(() => this.trigger()?.nativeElement.focus());
        }
    }

    protected async performAuthAction(action: () => Promise<void>): Promise<void> {
        this.busy.set(true);
        this.errorMessage.set('');

        try {
            await action();
        } catch (error) {
            this.errorMessage.set(error instanceof Error ? error.message : 'Authentication failed. Please try again.');
        } finally {
            this.busy.set(false);
        }
    }
}
