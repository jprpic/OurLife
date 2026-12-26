import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';
import { HouseholdManagementService, HOUSEHOLD_ROTATION_CONTINUATION_KEY } from './household-management.service';

describe('HouseholdManagementService', () => {
  let from: ReturnType<typeof vi.fn>;
  let rpc: ReturnType<typeof vi.fn>;
  let refreshMemberships: ReturnType<typeof vi.fn>;
  let reconcileRenamedHousehold: ReturnType<typeof vi.fn>;
  let reconcileRemovedMembership: ReturnType<typeof vi.fn>;
  let memberships: ReturnType<typeof signal<Array<{ id: string; name: string }>>>;
  let contextError: ReturnType<typeof signal<string | null>>;

  beforeEach(() => {
    const base = document.querySelector('base') ?? document.head.appendChild(document.createElement('base'));
    base.href = 'https://jprpic.github.io/OurLife/';
    sessionStorage.clear();
    rpc = vi.fn(async () => ({ data: [], error: null }));
    refreshMemberships = vi.fn(async () => undefined);
    reconcileRenamedHousehold = vi.fn();
    reconcileRemovedMembership = vi.fn();
    memberships = signal([{ id: 'household-1', name: 'Family' }]);
    contextError = signal(null);
    from = vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(async () => ({
          data: [
            { slot_key: 'slot-1', display_name: 'Alex', user_id: 'user-1' },
            { slot_key: 'slot-2', display_name: 'Bea', user_id: null },
          ],
          error: null,
        })),
      })),
      update: vi.fn(() => ({
        eq: vi.fn(() => ({
          select: vi.fn(async () => ({
            data: [{ id: 'household-1', name: 'Renamed' }],
            error: null,
          })),
        })),
      })),
    }));

    TestBed.configureTestingModule({
      providers: [
        HouseholdManagementService,
        {
          provide: AuthService,
          useValue: {
            initialized: signal(true),
            user: signal(null),
            client: { from, rpc },
          },
        },
        {
          provide: HouseholdContextService,
          useValue: {
            memberships,
            error: contextError,
            activeContext: signal({ kind: 'household', id: 'household-1', name: 'Family' }),
            refreshMemberships,
            reconcileRenamedHousehold,
            reconcileRemovedMembership,
          },
        },
      ],
    });
  });

  it('rejects a blank rename without writing', async () => {
    const service = TestBed.inject(HouseholdManagementService);
    const result = await service.renameHousehold('household-1', '   ');

    expect(result).toEqual({ kind: 'failed', reason: 'invalid-name', recoverable: true });
    expect(from).not.toHaveBeenCalled();
  });

  it('loads immutable slot names and statuses without exposing user IDs', async () => {
    const service = TestBed.inject(HouseholdManagementService);
    const result = await service.loadSlots('household-1');

    expect(result).toEqual({
      kind: 'loaded',
      slots: [
        { key: 'slot-1', name: 'Alex', status: 'claimed' },
        { key: 'slot-2', name: 'Bea', status: 'unclaimed' },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('user-1');
  });

  it('renames after a confirmed write and reconciles the context', async () => {
    const service = TestBed.inject(HouseholdManagementService);
    const result = await service.renameHousehold('household-1', '  Renamed  ');

    expect(result).toEqual({ kind: 'renamed', name: 'Renamed' });
    expect(reconcileRenamedHousehold).toHaveBeenCalledWith('household-1', 'Renamed');
  });

  it('rotates with a stored digest and returns a usable replacement link', async () => {
    rpc.mockResolvedValue({ data: [{ status: 'rotated' }], error: null });
    const service = TestBed.inject(HouseholdManagementService);
    const result = await service.rotateInvitation('household-1');

    expect(result.kind).toBe('rotated');
    if (result.kind === 'rotated') {
      expect(result.invitationUrl).toMatch(/^https:\/\/jprpic\.github\.io\/OurLife\/join\?token=/);
    }
    expect(rpc).toHaveBeenCalledWith(
      'rotate_household_invitation',
      expect.objectContaining({
        p_household_id: 'household-1',
        p_token_digest: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    );
    expect(sessionStorage.getItem(HOUSEHOLD_ROTATION_CONTINUATION_KEY)).toBeNull();
  });

  it('reconciles a confirmed leave to remove active membership', async () => {
    rpc.mockResolvedValue({ data: [{ status: 'left' }], error: null });
    const service = TestBed.inject(HouseholdManagementService);

    expect(await service.leaveHousehold('household-1')).toEqual({ kind: 'left' });
    expect(reconcileRemovedMembership).toHaveBeenCalledWith('household-1');
  });

  it('uncertain leave reconciles to Personal only after refresh proves absence', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    refreshMemberships.mockImplementation(async () => memberships.set([]));
    const service = TestBed.inject(HouseholdManagementService);

    const result = await service.leaveHousehold('household-1');
    expect(result.kind).toBe('left');
    expect(reconcileRemovedMembership).toHaveBeenCalledWith('household-1');
  });
});
