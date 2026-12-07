---
name: create-change
description: Create a ReffySpec proposal from ideation artifacts. Use when asked to plan a new change, write a proposal, or turn captured research into implementation tasks and spec deltas.
compatibility: Requires the Reffy CLI and an initialized Reffy workspace.
metadata:
  reffy-managed: "true"
  reffy-commands: '["reffy spec list","reffy plan create","reffy reindex","reffy plan validate"]'
  reffy-triggers: '["new change","plan create","turn artifact into proposal"]'
---

## When to use this skill
Use this when ideation has converged and you are ready to scaffold a formal ReffySpec change from one or more artifacts.

## Steps
1. Pick the source artifacts in `.reffy/artifacts/` that inform the change.
2. Pick the capabilities the change affects. Prefer existing ones (`reffy spec list`) and name new ones for what they describe, not for the change verb.
3. Run `reffy plan create --change-id <kebab-id> --artifacts <files> --title "<title>" --capability <name>`, repeating `--capability` for each capability. The output labels each one `existing` or `new`; a `new` label on a name you meant to reuse is a typo.
4. Fill in the scaffolded `proposal.md`, `design.md`, `tasks.md`, and `specs/<capability>/spec.md` deltas.
   Each delta requirement needs at least one `#### Scenario:`.
   If you rename a delta folder or add one later, run `reffy reindex` so the linked artifacts record the new paths.
   This tree is exhaustive: put durable decisions in `design.md`, checklist work in `tasks.md`, and exploratory context in indexed `.reffy/artifacts/` instead of adding change-local files.
5. For renames, use paired `FROM: ### Requirement: Old Name` and `TO: ### Requirement: New Name` lines under `## RENAMED Requirements`; rename pairs do not need scenarios.
6. Run `reffy plan validate <change-id>` and resolve every error before implementing.

## Failure modes
- If validation reports a missing scenario block, add at least one scenario to each requirement.
- Use a unique verb-led, kebab-case `change-id`.
