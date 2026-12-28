# Implementation Design: Recover from a failed or closed sync database connection

Source ticket: [Recover from a failed or closed sync database connection](./reliability-hardening.md#2-recover-from-a-failed-or-closed-sync-database-connection)

## Context

`HouseholdSyncRepository` (in `src/app/services/household-sync-engine.ts`) owns the IndexedDB database `our-life-household-sync-db` (stores `entities`, `outbox`, `cursors`). It opens the database lazily and caches the opening promise in `databasePromise`:

```ts
private openDatabase(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise;
    this.databasePromise = new Promise<IDBDatabase>((resolve, reject) => { ... });
    return this.databasePromise;
}
```

Two failure modes follow:

1. **A failed open is cached forever.** If `indexedDB.open` fails once (transient storage failure, blocked open), the cached promise stays rejected for the service lifetime; every later Household read/write rejects with the same error.
2. **A closed connection is cached forever.** If the open succeeds and the connection is later closed (browser storage eviction, another context closing the handle, or a programmatic close), `databasePromise` still resolves to the closed `IDBDatabase`. Every later `database.transaction(...)` throws `InvalidStateError`, so all Household reads and writes fail until Reload app.

`readOne`, `readAll`, and `write` each call `database.transaction(...)` directly (three acquisition sites). `household-sync-engine.spec.ts` uses fake-indexeddb (`import 'fake-indexeddb/auto'`) and constructs `new HouseholdSyncRepository('sync-test-' + uuid)` directly; calling `transaction()` on a connection closed with `db.close()` throws a `DOMException` with `name === 'InvalidStateError'` in that environment.

## Resolved decisions (2026-12-28)

- **Recover lazily on the next operation.** No timers, background reopen, or connection event listeners: forgetting a failed/closed connection and retrying on next use is enough and matches the app's on-demand sync model.
- **Retry at most once, only when the transaction could not be created.** If `database.transaction()` throws, nothing was applied, so one reopen + retry is safe. A transaction that started and then aborted (quota, constraint) propagates its error as today without retrying.
- **No public API change.** `HouseholdSyncRepository`'s methods stay as they are; recovery is internal. Keep the `HOUSEHOLD_SYNC_DATABASE_NAME` token and database version 1.
- **One internal transaction helper.** All three acquisition sites (`readOne`, `readAll`, `write`) go through one private `transaction(...)` helper that owns connection access, transaction creation, completion/abort handling, and the single reopen retry.

## Module interface

Public interface of `HouseholdSyncRepository` unchanged (`read`, `isLegacyImported`, `snapshotRequired`, `clearSnapshotRequired`, `importLegacy`, `create`, `patch`, `delete`, `listOutbox`, `getEntity`, `markCreateSubmitted`, `markOperationFailed`, `acknowledgeCreate`, `acknowledgePatch`, `acknowledgeDelete`, `getCursor`, `reconcile`).

Internal seams:

- A private connection cache entry holding the opening promise and the resolved `IDBDatabase` (or equivalent; only behaviour and identity checks are prescribed).
- `openDatabase()`: returns the current entry's opening promise or starts a new opening and stores it. When the opening resolves, the connection is recorded in the entry; when it rejects, the entry is forgotten.
- `forgetIfCurrent(...)`: clears the cache only when it still points at the given entry/connection, so a newer concurrent reopen is never discarded.
- `transaction<T>(storeNames, mode, action)`: obtains the connection, creates the transaction, runs `action(transaction, setResult)`, resolves on `transaction.oncomplete`, rejects on `transaction.onabort` or a synchronous throw from `action` (after aborting). If `connection.transaction(...)` throws with `name === 'InvalidStateError'`, it forgets that connection, opens once more, and retries the creation; a second failure propagates.
- `readOne`, `readAll`, `write` call `transaction(...)`; their existing semantics are unchanged (read result captured on `request.onsuccess` and resolved on transaction complete; write result captured via `complete(value)` and resolved on transaction complete; abort rejects with `transaction.error` or a generic error).

## Outcomes

| Situation | Result |
| --- | --- |
| First open succeeds | Connection cached; reads and writes use it. |
| Initial open fails (error event, throw, or `indexedDB` missing) | Current operation rejects with the open error; cache forgotten; the next operation opens again. |
| Open succeeded, connection later closed by the browser | Next operation's transaction creation fails with `InvalidStateError`; the closed connection is forgotten; one reopen; the operation succeeds. |
| Open succeeded, connection closed programmatically (`db.close()`) | Same as above: next read/write recovers via the one reopen. |
| Two operations overlap while an open or reopen is in flight | Both await the same opening promise; one open request. |
| Concurrent operations both observe `InvalidStateError` on the same closed connection | First forgets and reopens; the second forgets only if its connection is still the cached one, then shares the reopened connection rather than opening a third. |
| A started transaction aborts (quota/constraint) | Error propagates to the caller as today; no retry; connection kept. |
| A synchronous throw inside the transaction action | Transaction aborted (if still active) and promise rejected with the thrown error; no retry. |
| `indexedDB` is undefined | Rejects with "IndexedDB is required for Household synchronization."; cache forgotten so a later operation retries. |
| Reopen also fails | The operation rejects with the reopen's error; cache forgotten for the next attempt. |

## Main path

```text
openDatabase():
    if cache exists: return cache.opening
    entry = new cache entry
    entry.opening = new Promise(...)
        on success: entry.connection = db; resolve(db)
        on error: forget(entry); reject(error)
    cache = entry
    entry.opening.catch(() => forget(entry))     // forget only if cache === entry
    return entry.opening

transaction(storeNames, mode, action):
    connection = await openDatabase()
    try:
        tx = connection.transaction(storeNames, mode)
    catch error:
        if error.name !== 'InvalidStateError': throw error
        forgetIfConnectionIs(connection)
        connection = await openDatabase()
        tx = connection.transaction(storeNames, mode)   // a second failure propagates

    return new Promise(result):
        tx.oncomplete = () -> resolve(result)
        tx.onabort    = () -> reject(tx.error ?? generic error)
        try:
            action(tx, (value) -> result = value)
        catch error:
            abort tx if still active
            reject(error)
```

## Side-effect order and invariants

- A retry happens only after `connection.transaction(...)` threw, i.e. before any request was placed on a transaction - no transaction work runs twice.
- At most one immediate reopen per operation; a failed reopen propagates.
- Forgetting clears only the cache it owns (identity check), so concurrent callers never discard a newer opening or connection.
- All transaction lifecycle wiring (completion, abort, synchronous-throw abort) lives in the single private `transaction` helper; `readOne`, `readAll`, and `write` contain no direct `database.transaction(...)` call.
- Existing ordering and atomicity guarantees are unchanged: multi-store writes stay in one readwrite transaction; `read`, `reconcile`, `importLegacy`, `acknowledge*` and the other public methods keep their current call order and result shapes.

## Internal seams

- `openDatabase()` and the new private `transaction` helper inside `HouseholdSyncRepository`.
- The `HouseholdSyncRepository` class itself is exported and constructed directly in `household-sync-engine.spec.ts`, so tests exercise the public repository methods (`create`, `patch`, `read`, `listOutbox`, ...) without touching private helpers.

## Test seam and matrix

`src/app/services/household-sync-engine.spec.ts` - new `describe('HouseholdSyncRepository connection recovery')`, using `import 'fake-indexeddb/auto'` and a unique database name per test:

| Scenario | Assertion |
| --- | --- |
| Open fails once, then storage is available | Spy on `indexedDB.open` to fail on the first call (a fake request whose `onerror` fires asynchronously, or a thrown error). The first repository operation rejects; the next `create`/`read` succeeds. |
| Closed connection recovers | Perform a read to open, capture the `IDBDatabase` via the `indexedDB.open` spy's successful request result, call `db.close()`, then a `patch`/`create` and a `read` both succeed. |
| Started transaction failure is not retried | Trigger an aborting write (for example a `create`/`reconcile` path with invalid data such as a missing key that aborts the transaction), assert it rejects, and assert the repository remains usable for a follow-up read. |
| Concurrent first operations | Two `read` calls started together open the database once (`indexedDB.open` spy call count is 1). |
| `indexedDB` unavailable | Stub `globalThis.indexedDB` as undefined: the operation rejects with the existing message; restoring `indexedDB` lets the next operation succeed. |

Notes for the implementer:

- Restore spies (`vi.restoreAllMocks()`) and globals after each test so other specs are unaffected.
- Existing engine-level tests (`describe('HouseholdSyncEngine')`) must stay green unchanged; the repository's public methods keep their signatures.
- `fake-indexeddb`'s closed-connection error is a `DOMException` with `name === 'InvalidStateError'` (verified); detect by `name` rather than `instanceof DOMException` alone so non-browser environments that throw an error object with the same name are covered too.

## Open decisions

None.
