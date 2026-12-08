# Change: Require an explicit artifact selection in plan create

## Why
When `reffy plan create` gets no `--artifacts`, it links the new change to every artifact in the manifest. Each artifact then lists the change in `related_changes` and every scaffolded file in `derived_outputs`, and archive later rewrites those paths in all of them. That is almost never wanted, and it hides which artifacts the change really came from. On 2026-12-07, `update-provision-pod-auth` was created without `--artifacts` and linked all 60 artifacts. Fixing it meant rebuilding `.reffy/manifest.json` from the previous commit. The managed `supersede-change` skill tells agents to run `plan create` without `--artifacts`, so any agent that follows it hits the same problem.

## What Changes
- **BREAKING:** When the manifest has artifacts, `reffy plan create` requires `--artifacts <files>` or `--all`. Without either, it fails before writing anything, names both options, and lists the indexed artifacts it can choose from. A repository with no indexed artifacts needs neither option.
- The output reports how many artifacts were linked out of how many are indexed. With `--all` it adds a warning that every artifact was linked.
- The `supersede-change` skill, the managed instructions, and the usage text show `--artifacts`.

## Impact
- Affected specs: `artifact-planning`
- Affected code: `src/plan.ts`, `src/cli.ts`, `src/skills.ts`

## Supersedes
None

## Reffy References
- `plan-create-explicit-artifacts.md` - the problem, the proposed fix, and the open questions this change settles
