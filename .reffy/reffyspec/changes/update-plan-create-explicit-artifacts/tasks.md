## 1. Implementation
- [x] 1.1 Refuse an implicit selection in `createPlanScaffold` when the manifest has artifacts, with an error that names `--artifacts` and `--all` and lists the indexed artifacts.
- [x] 1.2 Report linked and indexed counts in the output, and warn when `--all` links every artifact.
- [x] 1.3 Show `--artifacts` in the `supersede-change` skill, the managed instructions, and the usage text, and add a breaking entry to `CHANGELOG.md` under Unreleased.

## 2. Tests
- [x] 2.1 Tests for the refusal (nothing written), an empty manifest, the `--all` warning, the counts, and the existing tests updated to pass a selection.

## 3. Verification
- [x] 3.1 Run `pnpm check`, `pnpm build`, and `pnpm test`, then `reffy plan validate update-plan-create-explicit-artifacts` and `reffy validate`.
