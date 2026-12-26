import { Component } from '@angular/core';

import { AccountMenuActionsComponent } from './account-menu-actions';
import { AccountMenuBaseComponent } from './account-menu-base';

@Component({
    selector: 'app-account-menu',
    standalone: true,
    imports: [AccountMenuActionsComponent],
    templateUrl: './account-menu.production.html',
    styleUrl: './account-menu.css',
})
export class AccountMenuComponent extends AccountMenuBaseComponent {}
