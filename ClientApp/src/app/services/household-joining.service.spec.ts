import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { User } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import {
  HOUSEHOLD_JOIN_CONTINUATION_KEY,
  HouseholdJoiningService,
} from './household-joining.service';
import { HouseholdContextService } from './household-context.service';

describe('HouseholdJoiningService', () => {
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
    base.href = '/OurLife/';
    window.history.replaceState(
      {},
      '',
      `/OurLife/join?token=${'A'.repeat(43)}`,
    );
    sessionStorage.clear();
    initialized = signal(true);
    user = signal<User | null>(null);
    signInWithGoogle = vi.fn(async () => undefined);
    rpc = vi.fn(async () => ({ data: [], error: null }));
    registerAndActivateMembership = vi.fn(async () => 'activated');

    TestBed.configureTestingModule({
      providers: [
        HouseholdJoiningService,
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

  it('requires authentication before resolving a valid invitation', async () => {
    const service = TestBed.inject(HouseholdJoiningService);
    const token = 'A'.repeat(43);

    const result = await service.beginFromLink(token);

    expect(result).toEqual({ kind: 'sign-in-required' });
    expect(sessionStorage.getItem(HOUSEHOLD_JOIN_CONTINUATION_KEY)).not.toBeNull();
    expect(window.location.pathname).toBe('/OurLife/join');
    expect(window.location.search).toBe('');
    expect(rpc).not.toHaveBeenCalled();

    const started = await service.continueWithGoogle();
    expect(started).toEqual({ kind: 'authentication-started' });
    expect(signInWithGoogle).toHaveBeenCalledWith('/join?resume=1');
  });

  it('resolves and returns only unclaimed named slots', async () => {
    user.set(testUser);
    rpc.mockResolvedValue({
      data: [
        {
          status: 'ready',
          household_id: 'household-1',
          household_name: 'Family',
          slot_key: 'slot-2',
          display_name: 'Bea',
        },
        {
          status: 'ready',
          household_id: 'household-1',
          household_name: 'Family',
          slot_key: 'slot-3',
          display_name: 'Casey',
        },
      ],
      error: null,
    });
    const service = TestBed.inject(HouseholdJoiningService);

    const result = await service.beginFromLink('A'.repeat(43));

    expect(result).toEqual({
      kind: 'ready',
      household: { id: 'household-1', name: 'Family' },
      unclaimedSlots: [
        { key: 'slot-2', name: 'Bea' },
        { key: 'slot-3', name: 'Casey' },
      ],
    });
    expect(rpc).toHaveBeenCalledWith(
      'resolve_household_invitation',
      expect.objectContaining({ p_token_digest: expect.stringMatching(/^[a-f0-9]{64}$/) }),
    );
  });

  it('activates an existing membership without offering another slot', async () => {
    user.set(testUser);
    rpc.mockResolvedValue({
      data: [
        {
          status: 'already_member',
          household_id: 'household-1',
          household_name: 'Family',
          slot_key: null,
          display_name: null,
        },
      ],
      error: null,
    });
    const service = TestBed.inject(HouseholdJoiningService);

    const result = await service.beginFromLink('A'.repeat(43));

    expect(registerAndActivateMembership).toHaveBeenCalledWith({
      id: 'household-1',
      name: 'Family',
    });
    expect(result).toEqual({
      kind: 'joined',
      household: { id: 'household-1', name: 'Family' },
      alreadyMember: true,
    });
    expect(sessionStorage.getItem(HOUSEHOLD_JOIN_CONTINUATION_KEY)).toBeNull();
  });

  it('atomically claims a slot and activates the confirmed membership', async () => {
    user.set(testUser);
    rpc
      .mockResolvedValueOnce({
        data: [
          {
            status: 'ready',
            household_id: 'household-1',
            household_name: 'Family',
            slot_key: 'slot-2',
            display_name: 'Bea',
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [
          {
            status: 'joined',
            household_id: 'household-1',
            household_name: 'Family',
            slot_key: 'slot-2',
            display_name: 'Bea',
          },
        ],
        error: null,
      });
    const service = TestBed.inject(HouseholdJoiningService);

    await service.beginFromLink('A'.repeat(43));
    const result = await service.claimSlot('slot-2');

    expect(rpc).toHaveBeenNthCalledWith(
      2,
      'claim_household_slot',
      expect.objectContaining({
        p_token_digest: expect.stringMatching(/^[a-f0-9]{64}$/),
        p_slot_key: 'slot-2',
      }),
    );
    expect(registerAndActivateMembership).toHaveBeenCalledWith({
      id: 'household-1',
      name: 'Family',
    });
    expect(result).toEqual({
      kind: 'joined',
      household: { id: 'household-1', name: 'Family' },
      alreadyMember: false,
    });
  });
});
