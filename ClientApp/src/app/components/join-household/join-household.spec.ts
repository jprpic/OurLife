import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { AuthService } from '../../services/auth.service';
import { HouseholdJoiningService } from '../../services/household-joining.service';
import { JoinHouseholdComponent } from './join-household';

describe('JoinHouseholdComponent', () => {
  let beginFromLink: ReturnType<typeof vi.fn>;
  let resumeAfterOAuth: ReturnType<typeof vi.fn>;
  let signInWithPassword: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    Object.assign(environment, { localPasswordSignIn: false });
    beginFromLink = vi.fn(async () => ({
      kind: 'ready' as const,
      household: { id: 'household-1', name: 'Family' },
      unclaimedSlots: [{ key: 'slot-2', name: 'Bea' }],
    }));
    resumeAfterOAuth = vi.fn(async () => ({ kind: 'sign-in-required' as const }));
    signInWithPassword = vi.fn(async () => undefined);

    TestBed.configureTestingModule({
      imports: [JoinHouseholdComponent],
      providers: [
        {
          provide: HouseholdJoiningService,
          useValue: {
            beginFromLink,
            resumeAfterOAuth,
            continueWithGoogle: vi.fn(),
            claimSlot: vi.fn(),
          },
        },
        { provide: AuthService, useValue: { signInWithPassword } },
        { provide: Router, useValue: { navigate: vi.fn() } },
      ],
    });
  });

  afterEach(() => {
    Object.assign(environment, { localPasswordSignIn: false });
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

  it('collects a local sign-in before resolving the invitation locally', async () => {
    Object.assign(environment, { localPasswordSignIn: true });
    beginFromLink.mockResolvedValue({ kind: 'sign-in-required' as const });
    window.history.replaceState({}, '', '/join?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    const fixture = TestBed.createComponent(JoinHouseholdComponent);
    fixture.detectChanges();
    await vi.waitFor(() => expect(beginFromLink).toHaveBeenCalled());
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;

    expect(host.textContent).not.toContain('Continue with Google');
    expect(host.querySelector('app-local-sign-in')).not.toBeNull();

    host.querySelector<HTMLInputElement>('input[type="email"]')!.value = 'invitee@ourlife.test';
    host.querySelector<HTMLInputElement>('input[type="password"]')!.value = 'LocalInvitee123!';
    host.querySelector('app-local-sign-in form')?.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    await fixture.whenStable();
    fixture.detectChanges();

    expect(signInWithPassword).toHaveBeenCalledWith('invitee@ourlife.test', 'LocalInvitee123!');
    expect(resumeAfterOAuth).toHaveBeenCalledOnce();
  });
});
