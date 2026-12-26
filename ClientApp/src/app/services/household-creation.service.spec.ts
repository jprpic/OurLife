import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { User } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';
import {
    HOUSEHOLD_CREATION_CONTINUATION_KEY,
    HouseholdCreationService,
} from './household-creation.service';
import { HouseholdContextService } from './household-context.service';

describe('HouseholdCreationService', () => {
    const testUser: User = {
        id: 'user-1',
        app_metadata: {},
        user_metadata: {},
        aud: 'authenticated',
        created_at: '2026-12-04T00:00:00.000Z',
    };

    let initialized: ReturnType<typeof signal<boolean>>;
    let user: ReturnType<typeof signal<User | null>>;
    let signInWithGoogle: ReturnType<typeof vi.fn>;
    let rpc: ReturnType<typeof vi.fn>;
    let registerAndActivateMembership: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        const base = document.querySelector('base') ?? document.head.appendChild(document.createElement('base'));
        base.href = 'https://jprpic.github.io/OurLife/';
        Object.assign(environment, { localPasswordSignIn: false });
        sessionStorage.clear();
        initialized = signal(false);
        user = signal<User | null>(null);
        signInWithGoogle = vi.fn(async () => undefined);
        rpc = vi.fn(async () => ({
            data: [{ household_id: 'household-1', household_name: 'Family' }],
            error: null,
        }));
        registerAndActivateMembership = vi.fn(async () => 'activated');

        TestBed.configureTestingModule({
            providers: [
                HouseholdCreationService,
                {
                    provide: AuthService,
                    useValue: {
                        initialized,
                        user,
                        signInWithGoogle,
                        client: { rpc },
                    },
                },
                {
                    provide: HouseholdContextService,
                    useValue: { registerAndActivateMembership },
                },
            ],
        });
    });

    it('rejects invalid drafts before persistence or authentication', async () => {
        const service = TestBed.inject(HouseholdCreationService);

        const result = await service.start({
            name: ' ',
            slotNames: ['Alex', ''],
            creatorSlotIndex: 0,
        });

        expect(result).toEqual({
            kind: 'failed',
            phase: 'validation',
            recoverable: true,
        });
        expect(sessionStorage.getItem(HOUSEHOLD_CREATION_CONTINUATION_KEY)).toBeNull();
        expect(signInWithGoogle).not.toHaveBeenCalled();
        expect(rpc).not.toHaveBeenCalled();
    });

    it('preserves a valid draft and starts Google OAuth when signed out', async () => {
        initialized.set(true);
        const service = TestBed.inject(HouseholdCreationService);

        const result = await service.start({
            name: 'Family',
            slotNames: ['Alex', 'Bea'],
            creatorSlotIndex: 0,
        });

        expect(result).toEqual({ kind: 'authentication-started' });
        expect(signInWithGoogle).toHaveBeenCalledWith(expect.stringContaining('create-household'));
        expect(sessionStorage.getItem(HOUSEHOLD_CREATION_CONTINUATION_KEY)).not.toBeNull();
        expect(rpc).not.toHaveBeenCalled();
    });

    it('defers to local password sign-in when the local stack has no Google provider', async () => {
        Object.assign(environment, { localPasswordSignIn: true });
        initialized.set(true);
        const service = TestBed.inject(HouseholdCreationService);

        const result = await service.start({
            name: 'Family',
            slotNames: ['Alex', 'Bea'],
            creatorSlotIndex: 0,
        });

        expect(result).toEqual({ kind: 'sign-in-required' });
        expect(signInWithGoogle).not.toHaveBeenCalled();
        expect(sessionStorage.getItem(HOUSEHOLD_CREATION_CONTINUATION_KEY)).not.toBeNull();
        expect(rpc).not.toHaveBeenCalled();
    });

    it('creates and activates a Household directly for a signed-in creator', async () => {
        initialized.set(true);
        user.set(testUser);
        const service = TestBed.inject(HouseholdCreationService);

        const result = await service.start({
            name: 'Family',
            slotNames: ['Alex', 'Bea'],
            creatorSlotIndex: 1,
        });

        expect(rpc).toHaveBeenCalledWith(
            'create_household',
            expect.objectContaining({
                p_name: 'Family',
                p_slot_names: ['Alex', 'Bea'],
                p_creator_slot_index: 1,
                p_operation_id: expect.any(String),
                p_invitation_token_digest: expect.stringMatching(/^[a-f0-9]{64}$/),
            }),
        );
        expect(registerAndActivateMembership).toHaveBeenCalledWith({
            id: 'household-1',
            name: 'Family',
        });
        expect(result).toMatchObject({
            kind: 'created',
            householdId: 'household-1',
            name: 'Family',
        });
        if (result.kind === 'created') {
            expect(result.invitationUrl).toMatch(/^https:\/\/jprpic\.github\.io\/OurLife\/join\?token=/);
        }
    });
});
