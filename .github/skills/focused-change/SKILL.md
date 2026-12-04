---
name: focused-change
description: "Complete a bounded code change together with directly related documentation and focused TDD or existing-test updates."
disable-model-invocation: true
---

Use this workflow for one small, bounded change where the target behavior, owning feature, and existing public test seam are already known. A focused change is complete only when production code, directly related documentation, and focused test evidence agree.

## 1. Confirm the slice

Use the supplied ticket, specification, issue, or concrete failing behavior as the authority. Read only the owning production path, its nearest tests, the documentation that describes the behavior, and applicable repository instructions. Select `CONTEXT.md` as a documentation owner only when the requested outcome introduces or changes a canonical domain term or an implementation-independent business rule.

Record a compact completion contract in the working context:

| Behavior               | Code owner            | Test seam                             | Documentation owner                                         |
| ---------------------- | --------------------- | ------------------------------------- | ----------------------------------------------------------- |
| Each requested outcome | Owning file or symbol | Existing test or one focused new test | Existing ticket, feature, API, or user-facing documentation |

Proceed while the work remains one existing module with no unresolved design decision. Escalate to `/implement` when it introduces persistence or migrations, external integrations, retries or concurrency, authorization or Business Unit boundaries, a new architectural seam, or multiple independent feature slices.

## 2. Establish the test seam

Find the highest existing public seam that observes the behavior. Choose one test path:

- **TDD:** for a new behavior or bug with a clear seam, write one failing test, make it pass, and refactor only within the slice.
- **Existing coverage:** when the behavior already has a focused test, update that test to express the requested outcome and confirm it fails before changing production code when practical.

Add a new test only when no existing test can prove the behavior without weakening its purpose. Keep assertions behavior-focused at the existing public seam. Use applicable repository instructions already in context; consult another skill only when a concrete testing or framework uncertainty blocks the slice.

## 3. Make the change

Implement only the completion contract in the owning feature. Update the named documentation owner in the same change so it describes the resulting behavior rather than the implementation process. If implementation feedback resolves domain meaning that the authority did not already capture, update the relevant `CONTEXT.md` glossary entry at that point. Otherwise, leave `CONTEXT.md` outside the task and omit no-change commentary. Documentation evidence is mandatory; name the changed path in the final report. For user-facing Angular text, update English, Slovenian, and Croatian translation resources together.

Preserve existing APIs, module boundaries, and local conventions. Keep the test and documentation updates close to the code change, with no speculative abstractions, unrelated cleanup, or broad refactors.

## 4. Validate proportionally

Run focused validation first and repair failures in the same slice:

- Frontend: the affected Angular tests, then `npm run build`; run lint or formatting checks when the changed files require them.
- Backend: affected tests, then the repository-required `dotnet build -c Release` for server changes.
- Documentation: verify links, headings, examples, and synchronized translations or ticket references.

Run a full suite only when the change affects a shared contract used outside the owning feature or the focused checks cannot cover its blast radius. Crossing persistence, authorization, Business Unit isolation, concurrency, or integration boundaries requires escalation to `/implement`, not expansion of this workflow. Record skipped broader checks and the reason.

## 5. Finish with a focused review

Check the task-owned diff, untracked files, completion contract, tests, documentation, and worktree status. Resolve findings within the slice. Escalate instead of widening the change when review reveals cross-feature, security-sensitive, or architectural work.

Leave changes uncommitted unless the user explicitly requests a commit. Report separately:

- code and documentation changed;
- tests added or updated;
- focused validation results;
- broader checks skipped and why;
- any unmet criterion or escalation needed.
