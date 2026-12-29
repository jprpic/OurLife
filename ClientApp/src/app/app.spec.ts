import '@angular/compiler';
import { Component, inject, signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from './app';
import { routes } from './app.routes';
import { APP_VERSION_LOADER } from './services/app-version.service';
import { AuthService } from './services/auth.service';
import {
  HouseholdContextService,
  HouseholdStartupRecoveryReason,
} from './services/household-context.service';
import { STARTUP_LOADING_TIMEOUT_MS, StartupLoadingService } from './services/startup-loading.service';

const routedProbeMounts: unknown[] = [];

@Component({
  selector: 'app-routed-probe',
  standalone: true,
  template: '<p class="routed-probe">Routed content</p>',
})
class RoutedProbeComponent {
  constructor() {
    routedProbeMounts.push(inject(HouseholdContextService).activeContext());
  }
}

describe('App', () => {
  let ready: WritableSignal<boolean>;
  let startupRecovery: WritableSignal<HouseholdStartupRecoveryReason | null>;
  let startupLoading: WritableSignal<boolean>;
  let retryStartup: ReturnType<typeof vi.fn>;
  let continueWithSavedContext: ReturnType<typeof vi.fn>;
  let revealStartupLoading: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    ready = signal(true);
    startupRecovery = signal(null);
    startupLoading = signal(false);
    retryStartup = vi.fn(async () => undefined);
    continueWithSavedContext = vi.fn();
    revealStartupLoading = vi.fn(() => {
      startupLoading.set(false);
    });
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
          provideRouter(routes),
          {
              provide: AuthService,
              useValue: {
                  initialized: signal(true),
                  user: signal(null),
              },
          },
          { provide: APP_VERSION_LOADER, useValue: vi.fn(async () => null) },
          {
              provide: HouseholdContextService,
              useValue: {
                  activeContext: () => ({ kind: 'personal' }),
                  memberships: () => [],
                  activeContextLabel: () => 'Personal',
                  loading: () => false,
                  error: () => null,
                  ready,
                  startupRecovery,
                  refreshMemberships: () => Promise.resolve(),
                  selectContext: () => Promise.resolve('selected'),
                  retryStartup,
                  continueWithSavedContext,
              },
          },
          {
              provide: StartupLoadingService,
              useValue: {
                  loading: startupLoading,
                  report: vi.fn(),
                  reveal: revealStartupLoading,
              },
          },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('shows a startup state instead of the shell until the context is ready', () => {
    ready.set(false);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;

    expect(compiled.querySelector('.app-startup')?.textContent).toContain('Opening your lists');
    expect(compiled.querySelector('.app-shell')).toBeNull();
    expect(compiled.querySelector('router-outlet')).toBeNull();
    expect(compiled.querySelector('app-context-switcher')).toBeNull();
  });

  it('renders the shell once the context becomes ready', () => {
    ready.set(false);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.app-shell')).toBeNull();

    ready.set(true);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;

    expect(compiled.querySelector('.app-startup')).toBeNull();
    expect(compiled.querySelector('.app-shell')).not.toBeNull();
    expect(compiled.querySelector('router-outlet')).not.toBeNull();
  });

  it('keeps the splash covering the shell until the first read settles', () => {
    ready.set(true);
    startupLoading.set(true);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    const shell = compiled.querySelector('.app-shell') as HTMLElement;

    expect(compiled.querySelector('.app-startup')?.textContent).toContain('Opening your lists');
    expect(shell).not.toBeNull();
    expect(shell.hasAttribute('hidden')).toBe(true);

    startupLoading.set(false);
    fixture.detectChanges();

    expect(compiled.querySelector('.app-startup')).toBeNull();
    expect(shell.hasAttribute('hidden')).toBe(false);
  });

  it('reveals the shell when the first read cover times out', () => {
    vi.useFakeTimers();
    ready.set(true);
    startupLoading.set(true);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    expect(revealStartupLoading).not.toHaveBeenCalled();

    vi.advanceTimersByTime(STARTUP_LOADING_TIMEOUT_MS);
    expect(revealStartupLoading).toHaveBeenCalledOnce();

    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.app-startup')).toBeNull();
    expect((compiled.querySelector('.app-shell') as HTMLElement).hasAttribute('hidden')).toBe(false);
  });

  it('shows a recoverable state when startup stalls, with Retry and Continue actions', () => {
    ready.set(false);
    startupRecovery.set('auth');
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;

    expect(compiled.querySelector('.app-startup-recovery')?.textContent).toContain('Retry');
    expect(compiled.querySelector('.app-shell')).toBeNull();

    (compiled.querySelector('.app-startup-retry') as HTMLButtonElement).click();
    expect(retryStartup).toHaveBeenCalledOnce();

    (compiled.querySelector('.app-startup-continue') as HTMLButtonElement).click();
    expect(continueWithSavedContext).toHaveBeenCalledOnce();
  });

  it('renders the shell once recovery resolves the context', () => {
    ready.set(false);
    startupRecovery.set('membership');
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.app-startup-recovery')).not.toBeNull();

    ready.set(true);
    startupRecovery.set(null);
    fixture.detectChanges();

    expect(compiled.querySelector('.app-startup-recovery')).toBeNull();
    expect(compiled.querySelector('.app-startup')).toBeNull();
    expect(compiled.querySelector('.app-shell')).not.toBeNull();
  });

  it('should render the app shell', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('OurLife');
  });

  it('should show only the two primary screens in navigation', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    const links = compiled.querySelectorAll('a[replaceurl]');

    expect(links).toHaveLength(2);
    expect(compiled.querySelector('app-account-menu')).not.toBeNull();
  });
});

describe('App readiness gate invariant', () => {
  afterEach(() => {
    routedProbeMounts.length = 0;
    TestBed.resetTestingModule();
  });

  it('mounts routed content only after ready resolves, never on the transient Personal default', async () => {
    const ready = signal(false);
    const activeContext = signal<{ kind: 'personal' } | { kind: 'household'; id: string; name: string }>({
      kind: 'personal',
    });
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([{ path: 'todo', component: RoutedProbeComponent }]),
        {
          provide: AuthService,
          useValue: {
            initialized: signal(true),
            user: signal(null),
          },
        },
        { provide: APP_VERSION_LOADER, useValue: vi.fn(async () => null) },
        {
          provide: HouseholdContextService,
          useValue: {
            activeContext,
            memberships: signal([]),
            activeContextLabel: signal('Personal'),
            loading: signal(false),
            error: signal(null),
            ready,
            startupRecovery: signal(null),
            refreshMemberships: vi.fn(async () => undefined),
            selectContext: vi.fn(async () => 'selected'),
            retryStartup: vi.fn(async () => undefined),
            continueWithSavedContext: vi.fn(),
          },
        },
        {
          provide: StartupLoadingService,
          useValue: {
            loading: signal(false),
            report: vi.fn(),
            reveal: vi.fn(),
          },
        },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await router.navigateByUrl('/todo');
    await fixture.whenStable();
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;

    expect(routedProbeMounts).toHaveLength(0);
    expect(compiled.querySelector('router-outlet')).toBeNull();
    expect(compiled.querySelector('.routed-probe')).toBeNull();

    activeContext.set({ kind: 'household', id: 'household-1', name: 'Family' });
    ready.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(routedProbeMounts).toEqual([{ kind: 'household', id: 'household-1', name: 'Family' }]);
    expect(compiled.querySelector('.routed-probe')?.textContent).toContain('Routed content');
  });
});
