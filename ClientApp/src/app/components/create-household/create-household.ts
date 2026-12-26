import { Component, EventEmitter, OnInit, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import {
    HouseholdCreationResult,
    HouseholdCreationService,
} from '../../services/household-creation.service';
import { LocalSignInComponent } from '../local-sign-in/local-sign-in.entry';

@Component({
    selector: 'app-create-household',
    imports: [FormsModule, LocalSignInComponent],
    templateUrl: './create-household.html',
    styleUrl: './create-household.css',
})
export class CreateHouseholdComponent implements OnInit {
    private readonly creation = inject(HouseholdCreationService);

    @Output() readonly cancelled = new EventEmitter<void>();

    protected readonly busy = signal(false);
    protected readonly result = signal<HouseholdCreationResult | null>(null);
    protected readonly copySuccess = signal(false);
    protected readonly copyError = signal(false);
    protected draftName = '';
    protected slotCount = 2;
    protected slotNames = ['', ''];
    protected creatorSlotIndex = 0;

    async ngOnInit(): Promise<void> {
        if (new URLSearchParams(window.location.search).has('create-household')) {
            this.busy.set(true);
            this.result.set(await this.creation.resumeAfterOAuth());
            this.busy.set(false);
        }
    }

    protected setSlotCount(value: number): void {
        const count = Number.isFinite(value)
            ? Math.max(2, Math.min(10, Math.round(value)))
            : 2;
        this.slotCount = count;
        this.slotNames = Array.from(
            { length: count },
            (_, index) => this.slotNames[index] ?? '',
        );
        if (this.creatorSlotIndex >= count) this.creatorSlotIndex = count - 1;
    }

    protected async submit(): Promise<void> {
        this.busy.set(true);
        this.result.set(await this.creation.start({
            name: this.draftName,
            slotNames: this.slotNames,
            creatorSlotIndex: this.creatorSlotIndex,
        }));
        this.busy.set(false);
    }

    protected async copyInvitation(): Promise<void> {
        const current = this.result();
        if (current?.kind !== 'created') return;
        this.copySuccess.set(false);
        this.copyError.set(false);
        try {
            if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
            await navigator.clipboard.writeText(current.invitationUrl);
            this.copySuccess.set(true);
        } catch {
            this.copyError.set(true);
        }
    }

    protected async shareInvitation(): Promise<void> {
        const current = this.result();
        if (current?.kind !== 'created') return;
        if (navigator.share) {
            await navigator.share({
                title: current.name,
                text: `Join ${current.name} on OurLife`,
                url: current.invitationUrl,
            });
        } else {
            await navigator.clipboard?.writeText(current.invitationUrl);
        }
    }

    protected acknowledge(): void {
        this.creation.acknowledgeCreated();
        this.cancelled.emit();
    }

    protected errorMessage(): string {
        const current = this.result();
        if (!current || current.kind !== 'failed') return '';
        if (current.phase === 'validation') return 'Complete the Household name and every slot name.';
        if (current.phase === 'authentication') return 'Google sign-in could not start or complete. Please try again.';
        if (current.phase === 'activation') return 'Setup succeeded, but this Household could not be activated. Retry activation.';
        return 'Household setup failed. Your draft is saved, so you can retry.';
    }

    protected async retryActivation(): Promise<void> {
        this.busy.set(true);
        this.result.set(await this.creation.resumeAfterOAuth());
        this.busy.set(false);
    }

    protected async finishAfterSignIn(): Promise<void> {
        this.busy.set(true);
        this.result.set(await this.creation.resumeAfterOAuth());
        this.busy.set(false);
    }
}
