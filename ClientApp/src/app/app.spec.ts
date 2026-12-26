import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';

import { App } from './app';
import { routes } from './app.routes';
import { AuthService } from './services/auth.service';
import { HouseholdContextService } from './services/household-context.service';

describe('App', () => {
  let ready: ReturnType<typeof signal<boolean>>;

  beforeEach(async () => {
    ready = signal(true);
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
          {
              provide: HouseholdContextService,
              useValue: {
                  activeContext: () => ({ kind: 'personal' }),
                  memberships: () => [],
                  loading: () => false,
                  error: () => null,
                  ready,
                  refreshMemberships: () => Promise.resolve(),
                  selectContext: () => Promise.resolve('selected'),
              },
          },
      ],
    }).compileComponents();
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
