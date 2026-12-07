# Add Local Password Sign-in to Account: Implementation Design

## Context

The existing Account menu uses `AuthService` for Google OAuth and sign-out. `AuthService` creates its Supabase client from the Angular environment selected at build time, and its auth-state listener updates the current user. The development build already points only to local Supabase, whose seeded fixture accounts use email/password while public sign-up is disabled.

Add a password sign-in path only to the local development Account experience. Keep Personal lists usable without authentication and production Google-only.

## Module interface

- `AuthService.signInWithPassword(email, password): Promise<void>` calls Supabase password sign-in and throws its error. Success is reflected through the existing auth-state listener and `user` signal; no separate session state or fallback is introduced.
- `AccountMenuComponent` presents the development-only email/password form when the build environment enables local password sign-in. It trims and validates the email, requires a password, disables submission while pending, and displays recoverable errors. The production build selects a Google-only Account entry and template, so password-form controls and labels are absent from its assets.
- The build flag is compile-time environment configuration: enabled only in `environment.development.ts`, disabled in the hosted `environment.ts`; the production Account entry/template is selected at build time. Local signup remains disabled in `supabase/config.toml`.

## Outcomes

| Situation | Result |
|---|---|
| Signed out in development | Email/password sign-in is offered; no account-creation or registration flow is shown. Personal lists remain usable. |
| Valid fixture credentials | A real local Supabase session is established; the auth-state listener updates the active account and Account shows its email. |
| Invalid credentials or unavailable local Auth | The error is visible and the user can correct credentials or retry; no success state is shown. |
| Signed in and user signs out | `AuthService.signOut()` clears the real local session; the menu returns to signed-out state and permits signing into the other fixture account. |
| Signed out in production | Account remains Google-only; no password controls or fixture credentials appear in production browser assets. |
| Local public registration is attempted | It remains disabled by local Supabase Auth configuration; the app exposes no registration action. |

## Main path

1. Angular selects one environment and Account entry at build time; the development flag enables password sign-in, while production selects the Google-only entry.
2. In development, the signed-out Account view collects email and password and submits to `AuthService.signInWithPassword`.
3. Supabase validates against local Auth. On success, the existing listener receives the session and updates `user`; on failure, the Account menu displays the error and remains usable for retry.
4. The user can sign out through the existing action, which clears the session. They can then sign in using the other seeded account; Household data requests use the newly active real session.
5. In production, the signed-out view continues to use Google OAuth only. Personal behavior remains ungated in either build.

## Side-effect order and invariants

- Only the build-selected Supabase client is used; local Auth failures never fall back to hosted Supabase.
- Authentication uses `signInWithPassword`; it does not create users. Existing local `enable_signup = false` remains in force.
- User/session state changes only through Supabase auth state; the UI does not claim success before that state arrives.
- Signing out must complete against Supabase before the UI returns to signed-out state. Errors remain visible and do not imply sign-out succeeded.
- No local credentials, admin key, service-role key, or password form is shipped in the production bundle. Personal lists remain usable while signed out.

## Internal seams

- `AuthService.signInWithPassword` owns the Supabase password-grant call and error propagation; existing `signOut` and auth-state tracking remain authoritative.
- `AccountMenuComponent` owns form state, pending/error display, build-specific presentation, and sign-in/sign-out interaction. Keep the form in its standalone template; do not move feature logic into the app shell.
- Angular environment and entry replacements select the local-enabled or Google-only Account presentation; do not add runtime URL detection or a second auth client.

## Test seam and matrix

Use the existing `AccountMenuComponent` TestBed spec as the highest UI seam, plus the existing `ClientApp/verify-build-config.mjs` dual-build asset check. Cover:

- The development signed-out view shows email/password inputs and no registration affordance; production browser assets contain no password-form controls or labels, while development assets do.
- Submitting the form calls password sign-in with entered credentials, shows a busy state while pending, and reflects signed-in state after the auth signal changes.
- Rejected sign-in displays an error, returns to an enabled/retryable form, and does not present a signed-in result.
- Sign-out success returns to signed-out state; after signing into another account the displayed identity follows the updated auth signal.
- Existing Google sign-in remains available in production; local sign-out and password sign-in failures remain visible.
- Manually smoke-test the two documented fixture credentials against local Supabase to verify real sessions and account switching; do not add automated browser E2E infrastructure.

## Open decisions

None. The ticket and local environment spec define the build separation, fixture accounts, disabled registration, and production Google-only behavior.
