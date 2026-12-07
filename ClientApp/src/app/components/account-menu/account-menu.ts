import { Component, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';

import { environment } from '../../../environments/environment';
import { AuthService } from '../../services/auth.service';

@Component({
    selector: 'app-account-menu',
    standalone: true,
    templateUrl: './account-menu.html',
    styleUrl: './account-menu.css',
})
export class AccountMenuComponent {
    protected readonly auth = inject(AuthService);
    protected readonly localPasswordSignInEnabled = environment.localPasswordSignIn;
    protected readonly busy = signal(false);
    protected readonly errorMessage = signal('');
    protected readonly open = signal(false);
    private readonly host = inject(ElementRef<HTMLElement>);
    private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');

    protected toggleMenu(): void {
        this.open.update((open) => !open);
        this.errorMessage.set('');
    }

    protected async signInWithGoogle(): Promise<void> {
        await this.performAuthAction(() => this.auth.signInWithGoogle('/todo'));
    }

    protected async signInWithPassword(
        emailField: HTMLInputElement,
        passwordField: HTMLInputElement,
        event: SubmitEvent,
    ): Promise<void> {
        event.preventDefault();
        if (this.busy()) return;

        const email = emailField.value.trim();
        const password = passwordField.value;
        emailField.value = email;
        if (!emailField.validity.valid || !password) {
            this.errorMessage.set('Enter a valid email address and password.');
            return;
        }

        await this.performAuthAction(() => this.auth.signInWithPassword(email, password));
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

    private async performAuthAction(action: () => Promise<void>): Promise<void> {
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
