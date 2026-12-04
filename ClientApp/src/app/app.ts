import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ContextSwitcherComponent } from './components/context-switcher/context-switcher';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, ContextSwitcherComponent],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
}
