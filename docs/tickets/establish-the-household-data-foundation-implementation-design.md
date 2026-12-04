# Establish the Household Data Foundation: Implementation Design

## Context

Add the cloud-only relational foundation for Household data without moving or changing Personal data in IndexedDB. The schema must support fixed named slots, multiple Households per account, shared Todo, Todo step, and Shopping item records, opaque invitations, cascading deletion, and database-enforced isolation.

The app currently uses Supabase for Google authentication; list data remains in IndexedDB, and there is no existing Supabase migration or database-test setup.

## Module interface

This ticket adds a Supabase migration and database test seam, not an Angular data service. Place Supabase CLI configuration, migrations, and SQL tests in a new repository-root `supabase/` directory.

Authenticated clients access Household rows through PostgREST under their user JWT. Define:

- `households` for Household identity.
- `household_members` for fixed slots, immutable display names, and a nullable claimed `user_id`.
- `todos`, `todo_steps`, and `shopping_items` for shared records; each has a required `household_id`.
- `household_invitation_tokens` for active and revoked invitation-token digests.

A small `SECURITY DEFINER` membership predicate supports non-recursive RLS checks. Pin its `search_path` and grant execution narrowly. Do not expose direct client writes to slots or invitation-token records; later create, join, leave, and rotation flows use narrowly scoped transactional database functions.

## Outcomes

| Situation | Database result |
|---|---|
| Current member reads or mutates a row for their Household | Allowed by table grants and RLS |
| Anonymous or unrelated account accesses Household rows | Reads return no rows; writes are denied |
| Duplicate slot, duplicate account slot within one Household, invalid foreign key, or cross-Household Todo step | Constraint failure |
| Household Todo is deleted | Its Todo steps are deleted by foreign-key cascade |
| Invitation is rotated | Previous token is no longer active; only a digest is persisted |
| Personal data is used | No database operation or migration touches it |

Use a unique `(household_id, slot_key)` constraint and a partial unique `(household_id, user_id)` constraint for claimed slots. This permits one account to belong to multiple Households while preventing duplicate claims within one Household. Enforce at most one active invitation per Household with a partial unique index.

## Main path

1. Apply a versioned migration that creates the tables, constraints, and supporting indexes.
2. Grant only the required authenticated table operations; enable RLS on every exposed table.
3. Attach policies using the membership predicate, including roster reads for current members.
4. Read and mutate shared list rows through PostgREST under the signed-in member's JWT.
5. Add transactional functions for Household setup and membership/invitation lifecycle in their later feature tickets.

## Side-effect order and invariants

- The migration is additive and leaves IndexedDB untouched.
- Every shared record has a required `household_id`.
- A Todo step references its parent with a composite `(household_id, todo_id)` foreign key to `(household_id, id)` on Todo, with `ON DELETE CASCADE`. This prevents cross-Household ownership and removes steps with their parent.
- Membership/slot and invitation lifecycle changes are not client-controlled direct DML.
- Persist only a cryptographic digest of a high-entropy invitation token. Rotation invalidates the previous digest atomically.
- RLS is the authorization authority, not client-side filtering.

## Internal seams

Keep the database design localized to the migration: table constraints and foreign keys, the private membership predicate, and per-table RLS policies and grants. Do not introduce Angular DI ports or frontend abstractions for this backend-only ticket.

## Test seam and matrix

Use a local Supabase/Postgres database with pgTAP tests, run through Supabase CLI `db test`. Test:

- Unique slot and per-Household account membership constraints, including that one account can join multiple Households.
- Foreign-key validity and rejection of a Todo step whose parent belongs to another Household.
- Cascading Todo deletion.
- At most one active invitation per Household and invalidation of the old token.
- Member access to their Household and denial of cross-Household access.
- Anonymous read and write denial.

## Open decisions

None. The schema and authorization choices follow the Household feature specification; create, join, and management workflows remain in their later tickets.
