import { Component, input, output } from '@angular/core';

/** Shared Refresh data / Reload app actions rendered by both account-menu builds. */
@Component({
    selector: 'app-account-menu-actions',
    standalone: true,
    templateUrl: './account-menu-actions.html',
    styleUrl: './account-menu-actions.css',
})
export class AccountMenuActionsComponent {
    readonly refreshing = input(false);
    readonly refreshError = input('');
    readonly reloading = input(false);
    readonly refresh = output<void>();
    readonly reload = output<void>();
}
