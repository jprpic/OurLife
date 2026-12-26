import { Component } from '@angular/core';

import { environment } from '../../../environments/environment';
import { AccountMenuActionsComponent } from './account-menu-actions';
import { AccountMenuBaseComponent } from './account-menu-base';

@Component({
    selector: 'app-account-menu',
    standalone: true,
    imports: [AccountMenuActionsComponent],
    templateUrl: './account-menu.html',
    styleUrl: './account-menu.css',
})
export class AccountMenuComponent extends AccountMenuBaseComponent {
    protected readonly localPasswordSignInEnabled = environment.localPasswordSignIn;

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
}
