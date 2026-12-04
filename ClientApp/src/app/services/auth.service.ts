import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { createClient } from '@supabase/supabase-js';
import type { User } from '@supabase/supabase-js';

import { environment } from '../../environments/environment';

export function buildOAuthRedirectUrl(returnTarget: string, baseUrl: string): string {
    const relativeTarget = returnTarget.replace(/^\/+/, '');
    return new URL(`./${relativeTarget}`, baseUrl).toString();
}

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
    readonly user = signal<User | null>(null);

    constructor() {
        const { data: { subscription } } = this.client.auth.onAuthStateChange((_event, session) => {
            this.user.set(session?.user ?? null);
            this.initialized.set(true);
        });

        this.destroyRef.onDestroy(() => subscription.unsubscribe());
    }

    async signInWithGoogle(returnTarget = '/todo'): Promise<void> {
        const { error } = await this.client.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: buildOAuthRedirectUrl(returnTarget, document.baseURI),
            },
        });

        if (error) throw error;
    }

    async signOut(): Promise<void> {
        const { error } = await this.client.auth.signOut();
        if (error) throw error;
    }
}
