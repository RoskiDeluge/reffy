# TODO: make `plan create` require `--artifacts` or `--all`

Status: todo, not scheduled. Captured 2026-12-07.

## Problem

When `reffy plan create` is given no `--artifacts`, it links the new change to every artifact in the manifest (`createPlanScaffold` in `src/plan.ts` treats an empty selection as `includeAllArtifacts`). Each artifact then gets the change in `related_changes`, and every scaffolded file in `derived_outputs`. Archive later rewrites those paths in every artifact, too.

That default is almost never wanted. A change usually comes from one or two artifacts, and linking it to all of them hides the real sources of the change.

- `update-provision-pod-auth` (2026-12-07) was created without `--artifacts`, so all 60 artifacts were linked to it. The archive output ("Linked artifacts updated: 60") made the problem visible. Fixing it meant rebuilding `.reffy/manifest.json` from the previous commit and linking only message 009. The over-linked manifest is still in commit `66f934e`.
- The managed `supersede-change` skill tells agents to run `reffy plan create --change-id <kebab-id> --title "<title>"` with no `--artifacts`, so any agent that follows it hits this. The `create-change` skill already shows `--artifacts`.

## Proposed fix

1. **Require a choice.** Make `reffy plan create` fail before writing anything unless it gets `--artifacts <files>` or `--all`. The error should name both options and list the artifacts it would otherwise have linked. A change with no source artifact could use an explicit `--artifacts none`, if that case turns out to be common.
2. **Fix the guidance.** Update the `supersede-change` skill to pass `--artifacts`, and check every other managed skill and the usage text for `plan create` without it.
3. **Warn on wide links.** When `--all` is used, or when the selection covers most of the manifest, have the output say so and print the count, so that a wide link is visible before archive.
4. **Mark it as breaking.** Scripts that rely on the default would break, so the CHANGELOG entry should say so. Plan it with the next release.

## Open questions

- Is `--artifacts none` needed, or should every change name at least one source artifact?
- Should `reffy validate` warn when one change appears in nearly every artifact's `related_changes`, to catch manifests that were linked this way before the fix?
