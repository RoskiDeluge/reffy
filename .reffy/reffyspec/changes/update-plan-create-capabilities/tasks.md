## 1. Plan create capabilities
- [x] 1.1 Parse a repeatable, comma-splittable `--capability` option for `reffy plan create`, rejecting names that are not kebab-case before writing files.
- [x] 1.2 Scaffold one `specs/<name>/spec.md` per capability, list all of them in the proposal's "Affected specs" and change bullets, and record every file in `derived_outputs`. Keep the derived name when the option is absent.
- [x] 1.3 Report each capability as `existing` or `new` in text and JSON output, and update usage text.

## 2. Reindex reconciliation
- [x] 2.1 Reconcile planning outputs of active changes during `reffy reindex`: drop missing outputs under the change directory and record unrecorded `proposal.md`, `tasks.md`, `design.md`, and `specs/*/spec.md` files for each linked artifact.
- [x] 2.2 Leave archived changes, absent change directories, and outputs outside the change directory untouched.
- [x] 2.3 Report the number of artifacts updated in reindex output.

## 3. Tests and docs
- [x] 3.1 Tests: multiple capabilities, comma values, invalid names, existing/new labels, and the default derived name.
- [x] 3.2 Tests: reindex after renaming a delta folder, after adding a delta by hand, and with an absent change directory.
- [x] 3.3 Update the `create-change` skill to recommend `--capability` and reindex after renames, and add a `CHANGELOG.md` entry under Unreleased.

## 4. Verification
- [x] 4.1 Run `pnpm check`, `pnpm build`, and `pnpm test`.
- [x] 4.2 Run `reffy plan validate update-plan-create-capabilities` and `reffy validate`.
