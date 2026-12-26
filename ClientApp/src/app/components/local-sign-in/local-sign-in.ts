import { Component, inject, input, output, signal } from '@angular/core';

import { AuthService } from '../../services/auth.service';

@Component({
    selector: 'app-local-sign-in',
    standalone: true,
    templateUrl: './local-sign-in.html',
    styleUrl: './local-sign-in.css',
})
export class LocalSignInComponent {
    private readonly auth = inject(AuthService);

    readonly submitLabel = input('Sign in');
    readonly signedIn = output<void>();

    protected readonly busy = signal(false);
    protected readonly errorMessage = signal('');

    protected async submit(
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

        this.busy.set(true);
        this.errorMessage.set('');
        try {
            await this.auth.signInWithPassword(email, password);
        } catch (error) {
            this.errorMessage.set(
                error instanceof Error ? error.message : 'Sign-in failed. Please try again.',
            );
            this.busy.set(false);
            return;
        }
        this.busy.set(false);
        this.signedIn.emit();
    }
}
