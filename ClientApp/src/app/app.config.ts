import {
  ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { provideServiceWorker } from '@angular/service-worker';
import { AppUpdateService } from './services/app-update.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      // Register right away instead of racing the app stability against the 30 s
      // fallback, which the 1 s page clocks can push to the timer.
      registrationStrategy: 'registerImmediately',
    }),
    // Begin update monitoring at launch even before the gated shell is ready.
    provideAppInitializer(() => {
      inject(AppUpdateService);
    }),
  ],
};
