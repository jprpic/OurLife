import { Component, computed, effect, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ContextSwitcherComponent } from './components/context-switcher/context-switcher';
import { AccountMenuComponent } from './components/account-menu/account-menu.entry';
import { HouseholdContextService } from './services/household-context.service';
import { STARTUP_LOADING_TIMEOUT_MS, StartupLoadingService } from './services/startup-loading.service';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, ContextSwitcherComponent, AccountMenuComponent],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected readonly context = inject(HouseholdContextService);
  protected readonly startupLoading = inject(StartupLoadingService);
  protected readonly showStartup = computed(() =>
    !this.context.ready() || this.startupLoading.loading(),
  );
  protected readonly recoveryMessage = computed(() =>
    this.context.startupRecovery() === 'auth'
      ? "We couldn't restore your account. Try again, or continue with your saved data."
      : "We couldn't confirm your Household. Try again, or continue with your saved data.",
  );

  constructor() {
    // If the first routed read never settles, reveal the shell so its own loading state
    // and the menu/reload path become reachable instead of trapping the user on the splash.
    effect((onCleanup) => {
      if (!this.context.ready() || !this.startupLoading.loading()) return;
      const timer = setTimeout(() => this.startupLoading.reveal(), STARTUP_LOADING_TIMEOUT_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  protected retryStartup(): void {
    void this.context.retryStartup();
  }

  protected continueWithSavedData(): void {
    this.context.continueWithSavedContext();
  }
}
