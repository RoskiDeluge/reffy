# Change: Name capabilities in plan create and reconcile scaffold outputs on reindex

## Why
`reffy plan create` scaffolds one spec delta at `specs/<capability>/spec.md`, deriving the capability from the change ID by stripping a leading `add-`, `update-`, `remove-`, or `refactor-`. It records that path in the `derived_outputs` of every linked artifact, and `reffy validate` fails when a recorded output is missing. Most changes target an existing capability or several, so the folder gets renamed and the manifest breaks until it is edited by hand. This happened for `skip-unchanged-remote-writes`, `add-campaign-broker-core`, and this change. Delta folders added by hand are also never recorded, so traceability is incomplete. Logical Assembly reported the same friction.

## What Changes
- `reffy plan create` accepts a repeatable `--capability <name>` option (comma-separated values also accepted). Each capability gets its own `specs/<name>/spec.md` scaffold, the proposal's "Affected specs" line lists them all, and every file is recorded in `derived_outputs`. Names must be kebab-case. Without the option, the derived name is used as today.
- The command output labels each capability as existing (a canonical spec exists under `.reffy/reffyspec/specs/`) or new, so a mistyped existing capability is visible at once.
- `reffy reindex` reconciles the planning outputs of active changes: for each artifact linked to a change whose directory exists under `.reffy/reffyspec/changes/<id>/`, it drops recorded outputs under that directory that no longer exist and records the change's planning files (`proposal.md`, `tasks.md`, `design.md`, `specs/*/spec.md`) that are not yet recorded. A rename or an added delta then needs only a reindex.

## Impact
- Affected specs: `artifact-planning`
- Affected code: `src/plan.ts`, `src/storage.ts`, `src/cli.ts`, `src/skills.ts` (create-change skill text)

## Supersedes
None

## Reffy References
- `plan-create-capability-naming.md` - the problem, the two proposed fixes, and the open questions this change settles
