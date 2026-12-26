import { Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ContextSwitcherComponent } from './components/context-switcher/context-switcher';
import { AccountMenuComponent } from './components/account-menu/account-menu.entry';
import { HouseholdContextService } from './services/household-context.service';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, ContextSwitcherComponent, AccountMenuComponent],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected readonly context = inject(HouseholdContextService);
}
