---
name: to-implementation-design
description: "Create an approved implementation-design handoff for one ticket before coding."
---

# To Implementation Design

Turn one approved ticket into a compact, persistent design handoff for `/implement`. Run this after `/to-tickets` and once per ticket that has non-obvious implementation design.

Use this for tickets involving external integrations, persistence or state transitions, retries or concurrency, multiple callers, or a non-obvious module seam. Skip it for mechanical edits, simple mappings, and localized copy changes.

## 1. Select the ticket

Read `docs/tickets/tickets.md` and the ticket's source spec, if one exists. Design one ticket at a time. If the user has not identified a ticket, ask which ticket to design. If its blockers are incomplete, report the blocker and stop.

## 2. Explore the implementation

Read the relevant production code, tests, domain model, ADRs, and integration contracts. Load `/codebase-design` and use its vocabulary: module, interface, implementation, seam, adapter, depth, leverage, and locality.

Identify existing callers and the highest useful test seam. Prefer an existing seam over a new one. Do not edit production code during this skill.

## 3. Draft the design brief

Produce a concise brief with these sections:

### Context

The ticket's behaviour and the implementation problem it creates.

### Module interface

What the caller invokes, the smallest meaningful inputs, the explicit result, and relevant error or ordering rules.

### Outcomes

A table of meaningful business situations and results. Make skipped, accepted, failed, retry, and similar states explicit where they apply. Do not use undocumented `null` or overlapping boolean pairs as business states.

### Main path

Plain-language pseudocode showing the orchestration from input to result. Keep it readable without framework knowledge.

### Side-effect order and invariants

State what is persisted before and after external calls, what must be idempotent or retryable, and what must remain true across failures.

### Internal seams

Name the private methods or feature-local collaborators that should own distinct phases. Keep the external interface small; do not introduce DI registrations or ports without a real variation or caller need.

### Test seam and matrix

Name the highest existing interface through which behaviour should be tested and list the focused scenarios that prove the outcomes and invariants.

### Open decisions

List only decisions that block implementation. Resolve them with the user before approval.

Use a Mermaid sequence diagram only when the side-effect order is materially easier to understand visually; the outcome table and pseudocode are the default.

## 4. Review and approve

Present the brief to the user and ask for approval. Iterate until:

- the interface matches the caller's actual need;
- outcomes are explicit and non-overlapping;
- the side-effect timeline is unambiguous;
- the seam and test surface are named;
- no blocking design decision remains.

Do not implement while the design is awaiting approval.

After approval, reconcile only the relevant glossary entry in `CONTEXT.md`. Update it when the design introduces or changes a canonical domain term or an implementation-independent business rule. When domain meaning is unchanged, leave `CONTEXT.md` untouched and add no no-change commentary to the handoff.

## 5. Persist the handoff

After approval, write the brief to:

```text
docs/tickets/<ticket-slug>-implementation-design.md
```

Use a relative link from the ticket in `docs/tickets/tickets.md` to the design file. Preserve the ticket's scope, ordering, and acceptance criteria. Do not mark acceptance criteria complete.

The skill is complete only when the approved design file exists, the ticket links to it, applicable domain-model changes are recorded, and `/implement` or `/focused-change` can start without reconstructing the module interface, outcomes, side-effect order, seam, or test matrix.
