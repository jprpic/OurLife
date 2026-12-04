import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HouseholdJoiningService } from '../../services/household-joining.service';
import { JoinHouseholdComponent } from './join-household';

describe('JoinHouseholdComponent', () => {
  let beginFromLink: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    beginFromLink = vi.fn(async () => ({
      kind: 'ready' as const,
      household: { id: 'household-1', name: 'Family' },
      unclaimedSlots: [{ key: 'slot-2', name: 'Bea' }],
    }));

    TestBed.configureTestingModule({
      imports: [JoinHouseholdComponent],
      providers: [
        {
          provide: HouseholdJoiningService,
          useValue: {
            beginFromLink,
            resumeAfterOAuth: vi.fn(),
            continueWithGoogle: vi.fn(),
            claimSlot: vi.fn(),
          },
        },
        { provide: Router, useValue: { navigate: vi.fn() } },
      ],
    });
  });

  it('shows only returned named slot choices after resolution', async () => {
    window.history.replaceState({}, '', '/join?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    const fixture = TestBed.createComponent(JoinHouseholdComponent);
    fixture.detectChanges();
    await vi.waitFor(() => expect(beginFromLink).toHaveBeenCalled());
    fixture.detectChanges();

    expect(beginFromLink).toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Join Family');
    expect(fixture.nativeElement.textContent).toContain('Bea');
  });
});
