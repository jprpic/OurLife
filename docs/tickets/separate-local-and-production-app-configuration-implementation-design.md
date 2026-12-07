# Separate Local and Production App Configuration: Implementation Design

## Context

The completed Supabase reset prerequisite provides an isolated local endpoint. The app's sole Supabase client is created by `AuthService` from the hosted values in `ClientApp/src/environments/environment.ts`. Angular already has development and production build targets, but they do not select separate Supabase configuration.

The change makes endpoint selection a compile-time build choice, not a runtime fallback.

## Module interface

Keep `AuthService.client` as the existing caller-facing interface: its URL and publishable key are selected by Angular's build configuration. `ng serve` and the development build use the local Supabase URL and publishable key; the production build uses the existing hosted URL and publishable key. Connection failures surface from the configured local client and never select another endpoint.

## Outcomes

| Situation | Result |
|---|---|
| Development build starts | Its Supabase client is configured only with the local URL and local publishable key. |
| Production build is generated | Its client remains configured only with the hosted URL and hosted publishable key. |
| Local Supabase is unavailable | Local requests fail against the local endpoint; there is no hosted retry or fallback. |
| Browser bundle is produced | It contains no local Auth-admin or service-role credential; only publishable client configuration is included. |

## Main path

1. Keep the existing hosted configuration as the production environment.
2. Add a development environment containing the local Supabase endpoint and its publishable key.
3. Configure Angular's existing development target to replace the imported production environment with the local one. Preserve the current production target and its hosted values.
4. Leave `AuthService` importing the same environment module and creating one client. Do not add runtime URL selection, retry-to-production behavior, or a second client.

## Side-effect order and invariants

- Angular selects one environment at build time; a running app never switches endpoints based on connection state.
- Development points only to the loopback Supabase endpoint; production continues to point only to the hosted endpoint.
- Both environments expose only the URL and publishable key needed by the browser. No service-role/Auth-admin credential is introduced into Angular configuration or bundled output.
- Preserve the existing `AuthService` client and its call sites; this ticket does not alter authentication UX or Supabase Auth behavior.

## Internal seams

- `angular.json` owns build-time environment replacement.
- The existing `src/environments/environment.ts` remains the hosted configuration; a development environment file owns the local values.
- `AuthService` remains the sole client-construction module. No new DI port, adapter, or runtime fallback is needed.

## Test seam and matrix

Use the Angular CLI build targets as the highest useful seam: the existing Vitest setup does not itself exercise Angular file replacement. Add focused build-configuration verification that builds both configurations and inspects their emitted browser assets. Verify:

- Development output contains the local URL and local publishable key, and not the hosted endpoint/key.
- Production output contains the hosted URL and hosted publishable key, and not the local endpoint/key.
- Neither output includes local Auth-admin/service-role credentials; no such credentials are declared in browser environment configuration.
- With local Supabase stopped, a development client remains configured for the local URL; build selection has no hosted fallback.

## Open decisions

None. The ticket and source specification define the endpoints, credentials' public-only role, and no-fallback behavior.
