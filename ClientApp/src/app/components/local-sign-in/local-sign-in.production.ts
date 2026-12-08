import { Component, input, output } from '@angular/core';

/**
 * Hosted builds never show local password sign-in. The production build swaps
 * this inert component in for the development one so the local email/password
 * form and its copy stay out of the deployed bundle.
 */
@Component({
    selector: 'app-local-sign-in',
    standalone: true,
    templateUrl: './local-sign-in.production.html',
})
export class LocalSignInComponent {
    readonly submitLabel = input('Sign in');
    readonly signedIn = output<void>();
}
