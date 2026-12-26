import { Component, OnInit, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

import { environment } from '../../../environments/environment';
import {
  HouseholdJoiningResult,
  HouseholdJoiningService,
} from '../../services/household-joining.service';
import { StartupLoadingService } from '../../services/startup-loading.service';
import { LocalSignInComponent } from '../local-sign-in/local-sign-in.entry';

@Component({
  selector: 'app-join-household',
  imports: [LocalSignInComponent],
  templateUrl: './join-household.html',
  styleUrl: './join-household.css',
})
export class JoinHouseholdComponent implements OnInit {
  private readonly joining = inject(HouseholdJoiningService);
  private readonly router = inject(Router);
  private readonly startupLoading = inject(StartupLoadingService);

  protected readonly localPasswordSignInEnabled = environment.localPasswordSignIn;
  protected readonly busy = signal(true);
  protected readonly result = signal<HouseholdJoiningResult | null>(null);

  constructor() {
    effect(() => this.startupLoading.report(this.busy()));
  }

  async ngOnInit(): Promise<void> {
    this.busy.set(true);
    const params = new URLSearchParams(window.location.search);
    if (params.has('resume')) {
      this.result.set(await this.joining.resumeAfterOAuth());
    } else {
      this.result.set(await this.joining.beginFromLink(params.get('token')));
    }
    this.busy.set(false);
  }

  protected async continueWithGoogle(): Promise<void> {
    this.busy.set(true);
    this.result.set(await this.joining.continueWithGoogle());
    this.busy.set(false);
  }

  protected async claimSlot(slotKey: string): Promise<void> {
    this.busy.set(true);
    this.result.set(await this.joining.claimSlot(slotKey));
    this.busy.set(false);
  }

  protected async retry(): Promise<void> {
    this.busy.set(true);
    this.result.set(await this.joining.resumeAfterOAuth());
    this.busy.set(false);
  }

  protected async finishAfterLocalSignIn(): Promise<void> {
    this.busy.set(true);
    this.result.set(await this.joining.resumeAfterOAuth());
    this.busy.set(false);
  }

  protected openHousehold(): void {
    void this.router.navigate(['/todo']);
  }

  protected errorMessage(): string {
    const current = this.result();
    if (!current || current.kind !== 'failed') return '';
    if (current.reason === 'malformed-link' || current.reason === 'invalid-invitation') {
      return 'This invitation is invalid or has expired.';
    }
    if (current.reason === 'no-slots') {
      return 'This invitation has no available slots.';
    }
    if (current.reason === 'slot-unavailable') {
      return 'That slot was just claimed. Choose another available slot.';
    }
    if (current.reason === 'activation') {
      return 'You joined, but this Household could not be activated. Retry activation.';
    }
    if (current.reason === 'authentication') {
      return 'Google sign-in could not start or complete. Please try again.';
    }
    return 'We could not reach the Household service. Please try again.';
  }
}
