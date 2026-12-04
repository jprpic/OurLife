import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { App } from './app';
import { routes } from './app.routes';
import { AuthService } from './services/auth.service';
import { HouseholdContextService } from './services/household-context.service';

describe('App', () => {
  beforeEach(async () => {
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

  it('should render the app shell', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('OurLife');
  });

  it('should replace history when switching main screens', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    const links = compiled.querySelectorAll('a[replaceurl]');

    expect(links).toHaveLength(3);
  });

  it('should load the account page instead of redirecting to the to-do page', async () => {
    const fixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/account');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(router.url).toBe('/account');
    expect((fixture.nativeElement as HTMLElement).querySelector('app-account-page')).not.toBeNull();
  });
});
