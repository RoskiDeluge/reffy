# TODO: let `plan create` name capabilities, and keep renames from breaking the manifest

Status: todo, not scheduled. Captured 2026-12-06.

## Problem

`reffy plan create` scaffolds exactly one spec delta, at `specs/<capability>/spec.md`. It derives `<capability>` from the change ID by stripping a leading `add-`, `update-`, `remove-`, or `refactor-` (`deriveCapabilityId` in `src/plan.ts`). It then records that file path in the `derived_outputs` of every linked artifact. `reffy validate` fails when a recorded derived output is missing (`src/manifest.ts`), so renaming the folder to the real capability breaks the manifest until the path is fixed by hand.

Most changes need a different name, because a spec delta should target an existing capability, or name a new one for what it describes rather than for the change verb.

- `skip-unchanged-remote-writes` scaffolded `specs/skip-unchanged-remote-writes/`, but the delta belonged in `remote-sync-snapshot-publication`. The rename broke `reffy validate` until `.reffy/manifest.json` was edited.
- `add-campaign-broker-core` scaffolded `specs/campaign-broker-core/`, but the change touches `campaign-coordination`, `manifest-identity`, `planning-validation`, and `artifact-planning`. The rename broke the manifest again. The three extra delta folders were created by hand and are not recorded in any artifact's `derived_outputs`, so traceability is incomplete as well.
- `add-remote-change-feed` happened to derive the right name, `remote-change-feed`.
- Logical Assembly logged the same friction in `reconstitution-process-notes.md` (`nuveris-v1 / nuveris`), so the problem is not specific to this repository.

Archive already handles this well: `prepareDerivedOutputReconciliation` in `src/storage.ts` maps moved paths and drops missing outputs scoped to the archived change. The gap is only between `plan create` and archive.

## Proposed fix

1. **Name capabilities up front.** Add a repeatable `--capability <name>` option to `reffy plan create`. Each value gets its own `specs/<name>/spec.md` scaffold, the proposal's "Affected specs" line lists them all, and every file is recorded in `derived_outputs`. Without the option, keep today's derived name. When a value matches an existing canonical capability under `.reffy/reffyspec/specs/`, the scaffold could start the delta with a `## MODIFIED Requirements` or `## ADDED Requirements` hint for that capability.
2. **Reconcile on reindex.** Have `reffy reindex` apply the same reconciliation archive uses, for each active change: drop recorded outputs under `.reffy/reffyspec/changes/<id>/` that no longer exist, and record spec deltas added to the change since it was scaffolded. A rename then needs only a reindex, which the normal workflow already runs.

The first fix removes the usual reason to rename, and the second makes any later rename or added capability safe.

## Alternative considered

Record `derived_outputs` at the change-directory level (`.reffy/reffyspec/changes/<id>/`) instead of per file, so renames inside a change never matter. This is the most robust option, but it changes the meaning of `derived_outputs`, which validation and archive treat as file paths today, so it would need a manifest contract change. Prefer the two fixes above unless file-level traceability turns out not to be used.

## Open questions

- Should validation report a missing derived output inside an active change as a warning rather than an error, as a third safety net?
- Should the scaffold's capability name be validated against the kebab-case rule and the list of canonical capabilities, with a warning for a likely typo of an existing one?
