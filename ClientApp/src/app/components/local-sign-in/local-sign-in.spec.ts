import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../services/auth.service';
import { LocalSignInComponent } from './local-sign-in';

describe('LocalSignInComponent', () => {
    let signInWithPassword: ReturnType<typeof vi.fn>;

    beforeEach(async () => {
        signInWithPassword = vi.fn(async () => undefined);

        await TestBed.configureTestingModule({
            imports: [LocalSignInComponent],
            providers: [{ provide: AuthService, useValue: { signInWithPassword } }],
        }).compileComponents();
    });

    function submitCredentials(
        fixture: ComponentFixture<LocalSignInComponent>,
        email: string,
        password: string,
    ): HTMLElement {
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector<HTMLInputElement>('input[type="email"]')!.value = email;
        host.querySelector<HTMLInputElement>('input[type="password"]')!.value = password;
        host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        return host;
    }

    it('signs in with the trimmed email and reports a signed-in account', async () => {
        const fixture = TestBed.createComponent(LocalSignInComponent);
        fixture.componentRef.setInput('submitLabel', 'Sign in and create');
        const signedIn = vi.fn();
        fixture.componentInstance.signedIn.subscribe(signedIn);
        fixture.detectChanges();

        expect((fixture.nativeElement as HTMLElement).textContent).toContain('Sign in and create');

        submitCredentials(fixture, '  member@ourlife.test  ', 'LocalMember123!');
        await fixture.whenStable();
        fixture.detectChanges();

        expect(signInWithPassword).toHaveBeenCalledWith('member@ourlife.test', 'LocalMember123!');
        expect(signedIn).toHaveBeenCalledOnce();
    });

    it('rejects an invalid email before contacting the auth service', async () => {
        const fixture = TestBed.createComponent(LocalSignInComponent);
        const signedIn = vi.fn();
        fixture.componentInstance.signedIn.subscribe(signedIn);
        fixture.detectChanges();

        const host = submitCredentials(fixture, 'not-an-email', 'LocalMember123!');
        await fixture.whenStable();
        fixture.detectChanges();

        expect(signInWithPassword).not.toHaveBeenCalled();
        expect(signedIn).not.toHaveBeenCalled();
        expect(host.querySelector('[role="alert"]')?.textContent).toContain('valid email');
    });

    it('shows sign-in failures and keeps the form retryable', async () => {
        signInWithPassword.mockRejectedValue(new Error('Invalid login credentials'));
        const fixture = TestBed.createComponent(LocalSignInComponent);
        const signedIn = vi.fn();
        fixture.componentInstance.signedIn.subscribe(signedIn);
        fixture.detectChanges();

        const host = submitCredentials(fixture, 'member@ourlife.test', 'wrong-password');
        await fixture.whenStable();
        fixture.detectChanges();

        expect(host.querySelector('[role="alert"]')?.textContent).toContain('Invalid login credentials');
        expect(host.querySelector<HTMLButtonElement>('form button')?.disabled).toBe(false);
        expect(signedIn).not.toHaveBeenCalled();
    });
});
