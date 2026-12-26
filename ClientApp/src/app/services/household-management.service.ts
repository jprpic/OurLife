import { Injectable, inject } from '@angular/core';

import { AuthService } from './auth.service';
import { HouseholdContextService } from './household-context.service';
import { buildAppUrl } from '../utils/app-url.utils';

export const HOUSEHOLD_ROTATION_CONTINUATION_KEY = 'ourlife-household-rotation-continuation';

export type HouseholdManagementSlot = {
  key: string;
  name: string;
  status: 'claimed' | 'unclaimed';
};

export type HouseholdManagementResult =
  | { kind: 'loaded'; slots: HouseholdManagementSlot[] }
  | { kind: 'renamed'; name: string }
  | { kind: 'rotated'; invitationUrl: string }
  | { kind: 'left' }
  | {
      kind: 'failed';
      reason:
        | 'invalid-name'
        | 'needs-connection'
        | 'unavailable-membership'
        | 'continuation-storage';
      recoverable: boolean;
    };

type RotationContinuation = {
  householdId: string;
  token: string;
  tokenDigest: string;
};

@Injectable({ providedIn: 'root' })
export class HouseholdManagementService {
  private readonly auth = inject(AuthService);
  private readonly context = inject(HouseholdContextService);

  async loadSlots(householdId: string): Promise<HouseholdManagementResult> {
    if (!this.context.memberships().some((membership) => membership.id === householdId)) {
      return { kind: 'failed', reason: 'unavailable-membership', recoverable: false };
    }

    const { data, error } = await this.auth.client
      .from('household_members')
      .select('slot_key, display_name, user_id')
      .eq('household_id', householdId);

    if (error) {
      return { kind: 'failed', reason: 'needs-connection', recoverable: true };
    }
    if (!Array.isArray(data)) {
      return { kind: 'failed', reason: 'needs-connection', recoverable: true };
    }
    if (data.length === 0) {
      return { kind: 'failed', reason: 'unavailable-membership', recoverable: false };
    }

    const slots = data.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const record = item as Record<string, unknown>;
      if (typeof record['slot_key'] !== 'string' || typeof record['display_name'] !== 'string') {
        return [];
      }
      return [{
        key: record['slot_key'],
        name: record['display_name'],
        status: record['user_id'] === null ? 'unclaimed' as const : 'claimed' as const,
      }];
    }).sort((first, second) => first.key.localeCompare(second.key));

    return { kind: 'loaded', slots };
  }

  async renameHousehold(householdId: string, name: string): Promise<HouseholdManagementResult> {
    const trimmedName = name.trim();
    if (!trimmedName) {
      return { kind: 'failed', reason: 'invalid-name', recoverable: true };
    }
    if (!this.context.memberships().some((membership) => membership.id === householdId)) {
      return { kind: 'failed', reason: 'unavailable-membership', recoverable: false };
    }

    const { data, error } = await this.auth.client
      .from('households')
      .update({ name: trimmedName })
      .eq('id', householdId)
      .select('id, name');

    if (error) {
      return { kind: 'failed', reason: 'needs-connection', recoverable: true };
    }
    const row = Array.isArray(data) ? data[0] : null;
    if (!row || typeof row !== 'object') {
      return { kind: 'failed', reason: 'needs-connection', recoverable: true };
    }
    const record = row as Record<string, unknown>;
    if (typeof record['id'] !== 'string' || record['id'] !== householdId
      || typeof record['name'] !== 'string') {
      return { kind: 'failed', reason: 'needs-connection', recoverable: true };
    }

    this.context.reconcileRenamedHousehold(householdId, record['name']);
    return { kind: 'renamed', name: record['name'] };
  }

  async rotateInvitation(householdId: string): Promise<HouseholdManagementResult> {
    if (!this.context.memberships().some((membership) => membership.id === householdId)) {
      return { kind: 'failed', reason: 'unavailable-membership', recoverable: false };
    }

    let continuation = this.readRotationContinuation(householdId);
    if (!continuation) {
      const token = this.createInvitationToken();
      const tokenDigest = await this.hashToken(token);
      continuation = { householdId, token, tokenDigest };
    }

    try {
      window.sessionStorage.setItem(
        HOUSEHOLD_ROTATION_CONTINUATION_KEY,
        JSON.stringify(continuation),
      );
    } catch {
      return { kind: 'failed', reason: 'continuation-storage', recoverable: true };
    }

    const { data, error } = await this.auth.client.rpc('rotate_household_invitation', {
      p_household_id: householdId,
      p_token_digest: continuation.tokenDigest,
    });
    if (error) {
      return { kind: 'failed', reason: 'needs-connection', recoverable: true };
    }

    const row = Array.isArray(data) ? data[0] : null;
    if (!row || typeof row !== 'object'
      || (row as Record<string, unknown>)['status'] !== 'rotated') {
      if (row && typeof row === 'object'
        && (row as Record<string, unknown>)['status'] === 'unavailable_membership') {
        this.context.reconcileRemovedMembership(householdId);
        return { kind: 'failed', reason: 'unavailable-membership', recoverable: false };
      }
      return { kind: 'failed', reason: 'needs-connection', recoverable: true };
    }

    this.clearRotationContinuation(householdId);
    return {
      kind: 'rotated',
      invitationUrl: buildAppUrl(`/join?token=${encodeURIComponent(continuation.token)}`),
    };
  }

  async leaveHousehold(householdId: string): Promise<HouseholdManagementResult> {
    if (!this.context.memberships().some((membership) => membership.id === householdId)) {
      return { kind: 'failed', reason: 'unavailable-membership', recoverable: false };
    }

    const { data, error } = await this.auth.client.rpc('leave_household', {
      p_household_id: householdId,
    });
    if (error) {
      await this.context.refreshMemberships();
      if (this.context.error()) {
        return { kind: 'failed', reason: 'needs-connection', recoverable: true };
      }
      if (!this.context.memberships().some((membership) => membership.id === householdId)) {
        this.context.reconcileRemovedMembership(householdId);
        return { kind: 'left' };
      }
      return { kind: 'failed', reason: 'needs-connection', recoverable: true };
    }

    const row = Array.isArray(data) ? data[0] : null;
    if (!row || typeof row !== 'object') {
      await this.context.refreshMemberships();
      if (this.context.error()) {
        return { kind: 'failed', reason: 'needs-connection', recoverable: true };
      }
      if (!this.context.memberships().some((membership) => membership.id === householdId)) {
        this.context.reconcileRemovedMembership(householdId);
        return { kind: 'left' };
      }
      return { kind: 'failed', reason: 'needs-connection', recoverable: true };
    }
    const status = (row as Record<string, unknown>)['status'];
    if (status === 'unavailable_membership') {
      this.context.reconcileRemovedMembership(householdId);
      return { kind: 'failed', reason: 'unavailable-membership', recoverable: false };
    }
    if (status !== 'left') {
      return { kind: 'failed', reason: 'needs-connection', recoverable: true };
    }

    this.context.reconcileRemovedMembership(householdId);
    return { kind: 'left' };
  }

  private readRotationContinuation(householdId: string): RotationContinuation | null {
    try {
      const raw = window.sessionStorage.getItem(HOUSEHOLD_ROTATION_CONTINUATION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<RotationContinuation>;
      if (parsed.householdId !== householdId
        || typeof parsed.token !== 'string'
        || typeof parsed.tokenDigest !== 'string'
        || !/^[A-Za-z0-9_-]{43}$/.test(parsed.token)
        || !/^[a-f0-9]{64}$/.test(parsed.tokenDigest)) {
        return null;
      }
      return parsed as RotationContinuation;
    } catch {
      return null;
    }
  }

  private clearRotationContinuation(householdId: string): void {
    try {
      const continuation = this.readRotationContinuation(householdId);
      if (continuation) window.sessionStorage.removeItem(HOUSEHOLD_ROTATION_CONTINUATION_KEY);
    } catch {
      // The replacement link remains usable if continuation cleanup fails.
    }
  }

  private createInvitationToken(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    let binary = '';
    bytes.forEach((byte) => binary += String.fromCharCode(byte));
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  private async hashToken(token: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    return Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0')).join('');
  }
}
