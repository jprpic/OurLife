import { Component, OnInit, inject, input, output, signal } from '@angular/core';

import {
  HouseholdManagementResult,
  HouseholdManagementService,
  HouseholdManagementSlot,
} from '../../services/household-management.service';

@Component({
  selector: 'app-household-management',
  templateUrl: './household-management.html',
  styleUrl: './household-management.css',
})
export class HouseholdManagementComponent implements OnInit {
  readonly householdId = input.required<string>();
  readonly householdName = input.required<string>();
  readonly closed = output<void>();
  readonly left = output<void>();

  private readonly service = inject(HouseholdManagementService);
  protected readonly slots = signal<HouseholdManagementSlot[]>([]);
  protected readonly renameName = signal('');
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);
  protected readonly invitationUrl = signal<string | null>(null);
  protected readonly leaveConfirming = signal(false);

  ngOnInit(): void {
    this.renameName.set(this.householdName());
    void this.loadSlots();
  }

  protected updateRenameName(event: Event): void {
    this.renameName.set((event.target as HTMLInputElement).value);
  }

  protected async loadSlots(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    const result = await this.service.loadSlots(this.householdId());
    this.applyResult(result);
  }

  protected async rename(): Promise<void> {
    this.error.set(null);
    this.success.set(null);
    const result = await this.service.renameHousehold(this.householdId(), this.renameName());
    this.applyResult(result);
  }

  protected async rotate(): Promise<void> {
    this.error.set(null);
    this.success.set(null);
    const result = await this.service.rotateInvitation(this.householdId());
    this.applyResult(result);
  }

  protected async copyInvitation(): Promise<void> {
    const url = this.invitationUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      this.success.set('Invitation link copied.');
    } catch {
      this.error.set('Could not copy the link. You can select and copy it manually.');
    }
  }

  protected async leave(): Promise<void> {
    this.error.set(null);
    const result = await this.service.leaveHousehold(this.householdId());
    if (result.kind === 'left') {
      this.left.emit();
    } else {
      this.applyResult(result);
    }
  }

  private applyResult(result: HouseholdManagementResult): void {
    this.loading.set(false);
    if (result.kind === 'loaded') {
      this.slots.set(result.slots);
      return;
    }
    if (result.kind === 'renamed') {
      this.renameName.set(result.name);
      this.success.set('Household renamed.');
      return;
    }
    if (result.kind === 'rotated') {
      this.invitationUrl.set(result.invitationUrl);
      this.success.set('Invitation link rotated.');
      return;
    }
    if (result.kind === 'left') {
      this.left.emit();
      return;
    }

    if (result.reason === 'invalid-name') {
      this.error.set('Enter a Household name.');
    } else if (result.reason === 'unavailable-membership') {
      this.error.set('This Household membership is no longer available.');
    } else if (result.reason === 'continuation-storage') {
      this.error.set('Could not save rotation state in this browser.');
    } else {
      this.error.set('Could not connect to Household data.');
    }
  }
}
