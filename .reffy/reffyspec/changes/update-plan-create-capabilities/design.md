## Context
`plan create` derives one capability name from the change ID and records its path in `derived_outputs`. Archive already reconciles those paths (`prepareDerivedOutputReconciliation` in `src/storage.ts`), but nothing does between scaffolding and archive. See `plan-create-capability-naming.md`.

## Goals / Non-Goals
- Goals: name the right capabilities up front; make renames and hand-added deltas inside an active change safe with a reindex.
- Non-Goals: changing the meaning of `derived_outputs` (the directory-level alternative in the artifact), scaffolding `MODIFIED` deltas with real requirement names, or repairing outputs of changes whose directory is gone.

## Decisions
- **Repeatable `--capability`.** Each value is one capability; a comma-separated value is split, matching `--artifacts`. Duplicates collapse. Every scaffold starts with `## ADDED Requirements`, which is valid for new and existing capabilities alike; the author switches to `MODIFIED` when editing an existing requirement.
- **Kebab-case is enforced, typo detection is not.** An invalid name is an error before any file is written. Instead of fuzzy matching, the output labels each capability `existing` or `new`, which makes a misspelled existing capability obvious.
- **Missing outputs stay validation errors.** The open question of downgrading a missing output in an active change to a warning is settled as no: reindex reconciliation removes the usual cause, and an error still catches outputs that reconciliation cannot explain.
- **Reconciliation scope.** Reindex reconciles only changes whose directory exists at `.reffy/reffyspec/changes/<id>/` (never `changes/archive/`). An artifact is linked to a change when its `related_changes` names the change or a recorded output lies under the change directory. For each link it drops recorded outputs under the directory that are not files and records the change's planning files that exist and are not recorded. Outputs elsewhere, and changes whose directory is absent, are left alone so validation still reports them.
- **Reporting.** Reindex reports the number of artifacts whose planning outputs it updated, in text output only when non-zero, and always in JSON.

## Risks / Trade-offs
- Recording every planning file of a linked change assumes an artifact links to the whole change, which is how `plan create` links today.
- Reindex now reads planning directories, which adds a few filesystem reads per active change.
