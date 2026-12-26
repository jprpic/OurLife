# Implementation Design: Confetti celebration on successful completion

Source ticket: [Confetti celebration on successful completion](./tickets.md#confetti-celebration-on-successful-completion)

## Context

There are two successful completion entry points and one non-celebrating completion path:

- Overview: `TodoPageComponent.toggleTodo(id)` calls `TodoService.toggleTodo(id)` and replaces the list on success. That service handles both Personal and Household scopes.
- Detail view: `TodoDetailPageComponent.toggleComplete()` computes the next item with `toggleTodoCompletion(...)` and persists it through `TodoService.updateTodo(...)`.
- Detail steps: `TodoDetailPageComponent.toggleStep(id)` updates only a todo step and must never celebrate.

Neither page owns any one-off visual effect today. There is no confetti dependency in `ClientApp/package.json`, and no `prefers-reduced-motion` handling outside CSS. The effect must live behind one injectable service, fire only after a successful active-to-complete transition, and remain safe offline and under the PWA service worker.

## Module interface

Add `canvas-confetti` as a dependency and `@types/canvas-confetti` as a dev dependency. All library usage and burst tuning stay inside:

**`CompletionCelebrationService`** — `src/app/services/completion-celebration.service.ts`, `@Injectable({ providedIn: 'root' })`

- `play(): void`
  - No inputs, no meaningful return, synchronous, fire-and-forget.
  - Best-effort: never throws and never rejects into callers, so it cannot turn a successful completion write into an error.
  - Honours `prefers-reduced-motion: reduce` on every call; reduced-motion users get no canvas creation and no animation.
  - Creates its single overlay canvas lazily on the first non-suppressed call and reuses it for later calls.
  - Owns an unexported `CELEBRATION_BURST` tuning constant: ~70 particles, narrow centered spread, gentle gravity, and `ticks` capped for an under-1.2-second lifetime. Passes `disableForReducedMotion: true`.
  - Uses `canvas-confetti`'s custom-canvas API with `resize: true` and `useWorker: false` so the bundled library needs no assets, network, or worker support.

Callers inject it with `inject(CompletionCelebrationService)`:

- `TodoPageComponent.toggleTodo(id)` — calls `play()` once after `TodoService.toggleTodo` resolves, only when the todo was active (found and `completedAt` empty) before the write.
- `TodoDetailPageComponent.toggleComplete()` — calls `play()` once after `TodoService.updateTodo` resolves, only when `current.completedAt` was empty before the write.
- No page, service, or utility other than `CompletionCelebrationService` imports the confetti library or knows burst parameters.

## Outcomes

| Situation | Result |
| --- | --- |
| Active todo completed from overview; write resolves | List updates; `play()` called once after the write resolves. |
| Active todo completed from detail view; write resolves | Todo state updates; `play()` called once after the write resolves. |
| Completion write fails (overview or detail) | Existing error behavior unchanged; `play()` not called. |
| Completed or recently completed todo toggled (reopen), write resolves | Todo reopens; `play()` not called. |
| Todo step completed or reopened in detail | Step updates; `play()` not called. |
| Detail view saved via "Save changes" (unrelated edit) | Normal save; `play()` not called. |
| Toggle requested for an id not present in the current list/todo | No write; `play()` not called. |
| User prefers reduced motion | `play()` returns before creating a canvas or starting animation. |
| Two active todos completed successfully in sequence | One burst per successful completion; the single canvas is reused. |
| Canvas/library call fails internally | Save result is unaffected; failure is swallowed inside `play()`. |

## Main path

```text
service.play():
    if no browser document available: return
    if prefers-reduced-motion is reduce: return
    if burst not created yet:
        canvas = create fixed full-viewport canvas, pointer-events none, aria-hidden
        append canvas to document body
        burst = canvasConfetti.create(canvas, { resize: true, useWorker: false })
    fire burst(CELEBRATION_BURST)          # fire-and-forget; swallow async rejection

overview.complete(todoId):
    target = find todo in current list by id
    wasActive = target exists and target.completedAt is empty
    try:
        todos = await todoService.toggleTodo(todoId)
        update list
        clear error
        if wasActive: celebration.play()
    catch error:
        record existing error
        # no celebration

detail.complete():
    current = current todo
    wasActive = current.completedAt is empty
    updated = toggleTodoCompletion(current, wasActive)
    try:
        await todoService.updateTodo(updated)
        set current todo to updated
        clear error
        if wasActive: celebration.play()
    catch error:
        restore current todo
        record existing error
        # no celebration
```

## Side-effect order and invariants

- Celebration ordering is strictly: capture whether the todo was active before the write → await the persistence write → update local state → call `play()`. `play()` is never called before the write resolves, and never on a rejected write.
- The active-to-complete decision comes from the pre-write todo state, not from the post-write return value, so a stale list cannot misclassify a reopen as a completion.
- `play()` is fire-and-forget from components; they never await it, and its internal errors are swallowed so a rendering failure cannot surface as a failed save.
- The completion service does not construct a canvas or touch the DOM at injection time. The canvas is created on the first non-suppressed `play()` and reused afterwards.
- Reduced-motion preference is evaluated per `play()` call, not cached at startup, and is also passed to the library via `disableForReducedMotion: true`.
- The canvas is a non-interactive, hidden-from-assistive-tech overlay (`pointer-events: none`, `aria-hidden="true"`); it never blocks clicks and carries no text.
- No changes to `TodoService` persistence ordering, sync patches, error propagation, or pure completion helpers.
- `canvas-confetti` is bundled into the app's JavaScript; it requires no runtime network requests or static assets, and `useWorker: false` avoids worker/OffscreenCanvas dependency in the service-worker environment.
- Burst tuning values are private to the service module; no other code can bypass the service to trigger or tune confetti.

## Internal seams

- `src/app/services/completion-celebration.service.ts` owns the library import, burst options, reduced-motion check, lazy canvas/instance creation, and error containment.
- `TodoPageComponent.toggleTodo` owns the overview pre-write active check and success gate.
- `TodoDetailPageComponent.toggleComplete` owns the detail pre-write active check and success gate; `toggleStep` remains untouched.
- `TodoService` and pure completion helpers are unchanged.
- No new tokens, ports, or DI registrations beyond the root-provided service; tests replace it through Angular providers.

## Test seam and matrix

| Seam | Scenarios |
| --- | --- |
| Rendered overview — `src/app/components/todo-page/todo-page.spec.ts` (provide a spy `CompletionCelebrationService`) | Completing an active todo calls `play` exactly once only after `toggleTodo` resolves (deferred promise proves no call before resolution); a rejected `toggleTodo` calls `play` zero times; toggling a recently completed todo (reopen) calls `play` zero times. |
| Rendered detail — `src/app/components/todo-detail-page/todo-detail-page.spec.ts` (provide a spy `CompletionCelebrationService`) | Completing an active todo calls `play` exactly once only after `updateTodo` resolves; a rejected `updateTodo` calls `play` zero times; reopening a completed todo calls `play` zero times; toggling a step, including a successful step completion, calls `play` zero times. Existing specs that complete a todo receive the spy provider too. |
| Service — `src/app/services/completion-celebration.service.spec.ts` (library import mocked; library internals not tested) | Construction creates no canvas and invokes no library call; first `play()` lazily creates one fixed, pointer-events-none, `aria-hidden` overlay canvas and passes the burst options including `disableForReducedMotion: true`; a second `play()` reuses the same canvas; when `matchMedia('(prefers-reduced-motion: reduce)')` matches, `play()` creates no canvas and invokes no library call. |

## Resolved decisions

- Use `canvas-confetti` with `@types/canvas-confetti`.
- `play()` returns `void`, is non-throwing, and is called synchronously after a successful completion write.
- Reduced motion is enforced both by an early `matchMedia` guard and `disableForReducedMotion: true`.
- The canvas is a single lazily created, reused fixed overlay owned by the service.
