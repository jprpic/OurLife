import { Injectable, inject } from '@angular/core';

import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';
import { buildAppUrl } from '../utils/app-url.utils';

export const HOUSEHOLD_CREATION_CONTINUATION_KEY = 'ourlife-household-creation-continuation';

export type HouseholdCreationDraft = {
    name: string;
    slotNames: string[];
    creatorSlotIndex: number;
};

export type HouseholdCreationResult =
    | { kind: 'authentication-started' }
    | { kind: 'sign-in-required' }
    | { kind: 'created'; householdId: string; name: string; invitationUrl: string }
    | { kind: 'failed'; phase: 'validation' | 'authentication' | 'setup' | 'activation'; recoverable: boolean };

type HouseholdCreationContinuation = {
    operationId: string;
    draft: HouseholdCreationDraft;
    invitationToken: string;
    invitationTokenDigest: string;
};

@Injectable({ providedIn: 'root' })
export class HouseholdCreationService {
    private readonly auth = inject(AuthService);
    private readonly context = inject(HouseholdContextService);

    async start(draft: HouseholdCreationDraft): Promise<HouseholdCreationResult> {
        const validationError = this.validate(draft);
        if (validationError) {
            return { kind: 'failed', phase: 'validation', recoverable: true };
        }

        const operationId = this.createOperationId();
        const invitationToken = this.createInvitationToken();
        const invitationTokenDigest = await this.hashToken(invitationToken);
        const continuation: HouseholdCreationContinuation = {
            operationId,
            draft: {
                name: draft.name.trim(),
                slotNames: draft.slotNames.map((name) => name.trim()),
                creatorSlotIndex: draft.creatorSlotIndex,
            },
            invitationToken,
            invitationTokenDigest,
        };

        try {
            window.sessionStorage.setItem(
                HOUSEHOLD_CREATION_CONTINUATION_KEY,
                JSON.stringify(continuation),
            );
        } catch {
            return { kind: 'failed', phase: 'setup', recoverable: true };
        }

        if (!this.auth.initialized() || !this.auth.user()) {
            if (environment.localPasswordSignIn) {
                // The local stack has no Google provider. The draft stays saved while
                // the caller collects a local email/password sign-in.
                return { kind: 'sign-in-required' };
            }
            try {
                await this.auth.signInWithGoogle('/?create-household=1');
                return { kind: 'authentication-started' };
            } catch {
                return { kind: 'failed', phase: 'authentication', recoverable: true };
            }
        }

        return this.execute(continuation);
    }

    async resumeAfterOAuth(): Promise<HouseholdCreationResult> {
        if (!this.auth.initialized()) {
            return { kind: 'failed', phase: 'authentication', recoverable: true };
        }
        if (!this.auth.user()) {
            return { kind: 'failed', phase: 'authentication', recoverable: true };
        }

        const continuation = this.readContinuation();
        if (!continuation) {
            return { kind: 'failed', phase: 'setup', recoverable: false };
        }
        return this.execute(continuation);
    }

    acknowledgeCreated(): void {
        try {
            window.sessionStorage.removeItem(HOUSEHOLD_CREATION_CONTINUATION_KEY);
        } catch {
            // The invitation remains visible and setup is still usable.
        }
    }

    private async execute(continuation: HouseholdCreationContinuation): Promise<HouseholdCreationResult> {
        const { draft } = continuation;
        const { data, error } = await this.auth.client.rpc('create_household', {
            p_name: draft.name,
            p_slot_names: draft.slotNames,
            p_creator_slot_index: draft.creatorSlotIndex,
            p_operation_id: continuation.operationId,
            p_invitation_token_digest: continuation.invitationTokenDigest,
        });

        if (error) {
            return { kind: 'failed', phase: 'setup', recoverable: true };
        }

        const row = Array.isArray(data) ? data[0] : null;
        if (!row || typeof row !== 'object') {
            return { kind: 'failed', phase: 'setup', recoverable: true };
        }

        const record = row as Record<string, unknown>;
        if (typeof record['household_id'] !== 'string' || typeof record['household_name'] !== 'string') {
            return { kind: 'failed', phase: 'setup', recoverable: true };
        }

        const activation = await this.context.registerAndActivateMembership({
            id: record['household_id'],
            name: record['household_name'],
        });
        if (activation !== 'activated') {
            return { kind: 'failed', phase: 'activation', recoverable: true };
        }

        const invitationUrl = buildAppUrl(
            `/join?token=${encodeURIComponent(continuation.invitationToken)}`,
        );
        return {
            kind: 'created',
            householdId: record['household_id'],
            name: record['household_name'],
            invitationUrl,
        };
    }

    private validate(draft: HouseholdCreationDraft): boolean {
        if (!draft.name.trim()) return true;
        if (draft.slotNames.length < 2 || draft.slotNames.length > 10) return true;
        if (draft.slotNames.some((name) => !name.trim())) return true;
        if (!Number.isInteger(draft.creatorSlotIndex)
            || draft.creatorSlotIndex < 0
            || draft.creatorSlotIndex >= draft.slotNames.length) return true;
        return false;
    }

    private readContinuation(): HouseholdCreationContinuation | null {
        try {
            const raw = window.sessionStorage.getItem(HOUSEHOLD_CREATION_CONTINUATION_KEY);
            return raw ? JSON.parse(raw) as HouseholdCreationContinuation : null;
        } catch {
            return null;
        }
    }

    private createOperationId(): string {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }

    private createInvitationToken(): string {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        let binary = '';
        bytes.forEach((byte) => binary += String.fromCharCode(byte));
        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    }

    private async hashToken(token: string): Promise<string> {
        const bytes = new TextEncoder().encode(token);
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
}
