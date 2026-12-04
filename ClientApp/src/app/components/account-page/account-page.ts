import { Component, inject, signal } from '@angular/core';

import { AuthService } from '../../services/auth.service';

@Component({
    selector: 'app-account-page',
    standalone: true,
    templateUrl: './account-page.html',
    styleUrl: './account-page.css',
})
export class AccountPageComponent {
    protected readonly auth = inject(AuthService);
    protected readonly busy = signal(false);
    protected readonly errorMessage = signal('');

    protected async signInWithGoogle(): Promise<void> {
        await this.performAuthAction(() => this.auth.signInWithGoogle());
    }

    protected async signOut(): Promise<void> {
        await this.performAuthAction(() => this.auth.signOut());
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
