import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { createClient } from '@supabase/supabase-js';
import type { User } from '@supabase/supabase-js';

import { environment } from '../../environments/environment';
import { buildAppUrl } from '../utils/app-url.utils';

@Injectable({ providedIn: 'root' })
export class AuthService {
    readonly client = createClient(environment.supabaseUrl, environment.supabasePublishableKey, {
        auth: {
            flowType: 'pkce',
            detectSessionInUrl: true,
            persistSession: true,
            autoRefreshToken: true,
        },
    });
    private readonly destroyRef = inject(DestroyRef);
    readonly initialized = signal(false);
    /**
     * Account identity is the account id: a same-account session update (token refresh,
     * metadata update) must not re-emit the user and re-run context verification.
     */
    readonly user = signal<User | null>(null, {
        equal: (left, right) => left?.id === right?.id,
    });

    constructor() {
        const { data: { subscription } } = this.client.auth.onAuthStateChange((_event, session) => {
            this.user.set(session?.user ?? null);
            this.initialized.set(true);
        });

        this.destroyRef.onDestroy(() => subscription.unsubscribe());
    }

    /**
     * Re-attempts session restoration when startup readiness has stalled waiting for
     * authentication. Applies whatever session the client can resolve and marks auth as
     * initialized; failures are swallowed so the bounded startup wait stays in control.
     */
    async restoreSession(): Promise<void> {
        try {
            const { data, error } = await this.client.auth.getSession();
            if (error) return;
            this.user.set(data.session?.user ?? null);
            this.initialized.set(true);
        } catch {
            // The startup timeout/recovery remains available when restoration still stalls.
        }
    }

    async signInWithGoogle(returnTarget = '/todo'): Promise<void> {
        const { error } = await this.client.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: buildAppUrl(returnTarget),
               // Always show Google's account chooser instead of silently
                // reusing the single account already signed into the browser.
                queryParams: {
                    prompt: 'select_account',
                },
            },
        });

        if (error) throw error;
    }

    async signInWithPassword(email: string, password: string): Promise<void> {
        const { error } = await this.client.auth.signInWithPassword({ email, password });
        if (error) throw error;
    }

    async signOut(): Promise<void> {
        const { error } = await this.client.auth.signOut();
        if (error) throw error;
    }
}
