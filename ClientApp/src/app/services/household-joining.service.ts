import { Injectable, inject } from '@angular/core';

import { buildAppUrl } from '../utils/app-url.utils';
import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';

export const HOUSEHOLD_JOIN_CONTINUATION_KEY = 'ourlife-household-join-continuation';

export type JoiningHousehold = { id: string; name: string };
export type JoiningSlot = { key: string; name: string };

export type HouseholdJoiningResult =
  | { kind: 'sign-in-required' }
  | { kind: 'authentication-started' }
  | { kind: 'ready'; household: JoiningHousehold; unclaimedSlots: JoiningSlot[] }
  | { kind: 'joined'; household: JoiningHousehold; alreadyMember: boolean }
  | {
      kind: 'failed';
      reason:
        | 'invalid-invitation'
        | 'no-slots'
        | 'slot-unavailable'
        | 'network'
        | 'activation'
        | 'authentication'
        | 'malformed-link';
      recoverable: boolean;
    };

type HouseholdJoinContinuation = { token: string; tokenDigest: string };

@Injectable({ providedIn: 'root' })
export class HouseholdJoiningService {
  private readonly auth = inject(AuthService);
  private readonly context = inject(HouseholdContextService);

  async beginFromLink(token: string | null): Promise<HouseholdJoiningResult> {
    if (!this.isValidToken(token)) {
      this.clearContinuation();
      return { kind: 'failed', reason: 'malformed-link', recoverable: false };
    }

    const validToken = token as string;
    const tokenDigest = await this.hashToken(validToken);
    try {
      window.sessionStorage.setItem(
        HOUSEHOLD_JOIN_CONTINUATION_KEY,
        JSON.stringify({ token: validToken, tokenDigest }),
      );
    } catch {
      return { kind: 'failed', reason: 'network', recoverable: true };
    }

    this.removeTokenFromVisibleUrl();

    if (!this.auth.initialized() || !this.auth.user()) {
      return { kind: 'sign-in-required' };
    }
    return this.resolve();
  }

  async continueWithGoogle(): Promise<HouseholdJoiningResult> {
    if (!this.readContinuation()) {
      return { kind: 'failed', reason: 'invalid-invitation', recoverable: false };
    }
    try {
      await this.auth.signInWithGoogle('/join?resume=1');
      return { kind: 'authentication-started' };
    } catch {
      return { kind: 'failed', reason: 'authentication', recoverable: true };
    }
  }

  async resumeAfterOAuth(): Promise<HouseholdJoiningResult> {
    if (!this.auth.initialized()) {
      return { kind: 'failed', reason: 'authentication', recoverable: true };
    }
    if (!this.auth.user()) {
      return { kind: 'sign-in-required' };
    }
    return this.resolve();
  }

  async claimSlot(slotKey: string): Promise<HouseholdJoiningResult> {
    const continuation = this.readContinuation();
    if (!continuation) {
      return { kind: 'failed', reason: 'invalid-invitation', recoverable: false };
    }
    if (!slotKey.trim()) {
      return { kind: 'failed', reason: 'slot-unavailable', recoverable: true };
    }

    const { data, error } = await this.auth.client.rpc('claim_household_slot', {
      p_token_digest: continuation.tokenDigest,
      p_slot_key: slotKey,
    });
    if (error) {
      return { kind: 'failed', reason: 'network', recoverable: true };
    }

    const row = Array.isArray(data) ? data[0] : null;
    const status = this.rowStatus(row);
    if (status === 'slot_unavailable') {
      const refreshed = await this.resolve();
      if (refreshed.kind === 'ready') return refreshed;
      if (refreshed.kind === 'failed' && refreshed.reason === 'no-slots') {
        return refreshed;
      }
      return { kind: 'failed', reason: 'slot-unavailable', recoverable: true };
    }
    if (status === 'invalid_invitation') {
      return { kind: 'failed', reason: 'invalid-invitation', recoverable: false };
    }
    if (status === 'no_slots') {
      return { kind: 'failed', reason: 'no-slots', recoverable: false };
    }
    if (status !== 'joined' && status !== 'already_member') {
      return { kind: 'failed', reason: 'network', recoverable: true };
    }

    const household = this.rowHousehold(row);
    if (!household) {
      return { kind: 'failed', reason: 'network', recoverable: true };
    }
    const activation = await this.context.registerAndActivateMembership(household);
    if (activation !== 'activated') {
      return { kind: 'failed', reason: 'activation', recoverable: true };
    }
    this.clearContinuation();
    return {
      kind: 'joined',
      household,
      alreadyMember: status === 'already_member',
    };
  }

  private async resolve(): Promise<HouseholdJoiningResult> {
    const continuation = this.readContinuation();
    if (!continuation) {
      return { kind: 'failed', reason: 'invalid-invitation', recoverable: false };
    }

    const { data, error } = await this.auth.client.rpc('resolve_household_invitation', {
      p_token_digest: continuation.tokenDigest,
    });
    if (error) {
      return { kind: 'failed', reason: 'network', recoverable: true };
    }
    if (!Array.isArray(data) || data.length === 0) {
      return { kind: 'failed', reason: 'invalid-invitation', recoverable: false };
    }

    const first = data[0] as Record<string, unknown>;
    const status = this.rowStatus(first);
    if (status === 'invalid_invitation') {
      return { kind: 'failed', reason: 'invalid-invitation', recoverable: false };
    }
    if (status === 'no_slots') {
      return { kind: 'failed', reason: 'no-slots', recoverable: false };
    }

    const household = this.rowHousehold(first);
    if (!household) {
      return { kind: 'failed', reason: 'network', recoverable: true };
    }

    if (status === 'already_member') {
      const activation = await this.context.registerAndActivateMembership(household);
      if (activation !== 'activated') {
        return { kind: 'failed', reason: 'activation', recoverable: true };
      }
      this.clearContinuation();
      return { kind: 'joined', household, alreadyMember: true };
    }

    if (status !== 'ready') {
      return { kind: 'failed', reason: 'network', recoverable: true };
    }

    const unclaimedSlots = data.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const row = item as Record<string, unknown>;
      if (row['status'] !== 'ready') return [];
      if (typeof row['slot_key'] !== 'string' || typeof row['display_name'] !== 'string') return [];
      return [{ key: row['slot_key'], name: row['display_name'] }];
    });
    return { kind: 'ready', household, unclaimedSlots };
  }

  private rowStatus(row: unknown): string | null {
    if (!row || typeof row !== 'object') return null;
    const status = (row as Record<string, unknown>)['status'];
    return typeof status === 'string' ? status : null;
  }

  private rowHousehold(row: unknown): JoiningHousehold | null {
    if (!row || typeof row !== 'object') return null;
    const record = row as Record<string, unknown>;
    if (
      typeof record['household_id'] !== 'string' ||
      typeof record['household_name'] !== 'string'
    ) {
      return null;
    }
    return { id: record['household_id'], name: record['household_name'] };
  }

  private readContinuation(): HouseholdJoinContinuation | null {
    try {
      const raw = window.sessionStorage.getItem(HOUSEHOLD_JOIN_CONTINUATION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<HouseholdJoinContinuation>;
      if (
        !this.isValidToken(parsed.token) ||
        typeof parsed.tokenDigest !== 'string' ||
        !/^[a-f0-9]{64}$/.test(parsed.tokenDigest)
      )
        return null;
      return { token: parsed.token, tokenDigest: parsed.tokenDigest };
    } catch {
      return null;
    }
  }

  private clearContinuation(): void {
    try {
      window.sessionStorage.removeItem(HOUSEHOLD_JOIN_CONTINUATION_KEY);
    } catch {
      // The in-memory join result remains usable.
    }
  }

  private removeTokenFromVisibleUrl(): void {
    const url = new URL(window.location.href);
    if (url.pathname === new URL(buildAppUrl('/join')).pathname) {
      url.searchParams.delete('token');
      url.searchParams.delete('resume');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }

  private isValidToken(token: unknown): token is string {
    return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
  }

  private async hashToken(token: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
      '',
    );
  }
}
