import { Component, computed, input } from '@angular/core';

import type { SyncEntityType, SyncState } from '../../models/sync.model';
import { describeSyncState, isConfirmedOffline } from '../../utils/sync-feedback.utils';

@Component({
    selector: 'app-sync-status',
    standalone: true,
    templateUrl: './sync-status.html',
    styleUrl: './sync-status.css',
})
export class SyncStatusComponent {
    readonly state = input<SyncState | undefined>(undefined);
    readonly pendingFields = input<string[] | undefined>(undefined);
    readonly entityType = input.required<SyncEntityType>();
    readonly mode = input<'marker' | 'detail'>('marker');

    protected readonly descriptor = computed(() => describeSyncState({
        state: this.state(),
        pendingFields: this.pendingFields(),
        entityType: this.entityType(),
        offline: isConfirmedOffline(),
    }));
}
