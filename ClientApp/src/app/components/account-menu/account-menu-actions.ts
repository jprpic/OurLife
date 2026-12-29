import { Component, computed, inject, input, output } from '@angular/core';

import { AppVersionService } from '../../services/app-version.service';
import { describeAppVersion } from '../../utils/app-version.utils';

/** Shared Refresh data / Reload app actions rendered by both account-menu builds. */
@Component({
    selector: 'app-account-menu-actions',
    standalone: true,
    templateUrl: './account-menu-actions.html',
    styleUrl: './account-menu-actions.css',
})
export class AccountMenuActionsComponent {
    private readonly appVersion = inject(AppVersionService);
    readonly refreshing = input(false);
    readonly refreshError = input('');
    readonly reloading = input(false);
    readonly refresh = output<void>();
    readonly reload = output<void>();
    protected readonly versionLabel = computed(() => describeAppVersion(this.appVersion.info()));
}
