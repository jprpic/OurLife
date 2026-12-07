# ClientApp

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 21.2.24.

Node version v22.14.0

## Development server

To start a local development server, run:

```bash
ng serve
```

The development server uses the local Supabase endpoint and publishable key. Start the local Supabase stack first; an unavailable local service does not fall back to the hosted project. Open `http://localhost:4200/` after the server starts.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This builds the production configuration with the hosted Supabase endpoint and publishable key. For a development build that uses local Supabase, run `ng build --configuration development`. Angular's `serve` target defaults to development.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner and verify both emitted Supabase build configurations, run:

```bash
npm test
```

To run only the build-configuration verification, run `npm run test:build-config`.

## Local Supabase test environment

Use [the local test environment guide](../../docs/local-test-environment.md) to start Docker-backed local Supabase, reset deterministic Auth/Household fixtures, run the SQL authorization suite, and stop the stack.

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Google sign-in

The account page at `/account` provides a Google OAuth login/logout test using Supabase Auth. This flow uses the hosted project and is available only in the production build; `ng serve` uses local Supabase.

Before testing locally:

1. In Supabase Auth URL Configuration, set the Site URL to `https://jprpic.github.io/OurLife/` and add `https://jprpic.github.io/OurLife/**` and `http://localhost:4200/**` to the allowed redirect URLs.
2. In the Google OAuth client settings, ensure the authorized redirect URI is `https://mpywthnrnpuaiircjayd.supabase.co/auth/v1/callback`.

The Supabase URL and `sb_publishable_...` key in the selected environment file are public client configuration included in the browser bundle. The development build contains only the local values. Do not put a Supabase `service_role` or secret key in this app. This slice only tests authentication; it does not add route protection, database ownership, or `user_id` columns.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
