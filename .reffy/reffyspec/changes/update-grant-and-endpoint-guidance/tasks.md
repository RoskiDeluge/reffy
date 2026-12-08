## 1. Implementation
- [x] 1.1 Add the credential-by-digest rule to the `spirit` and `watcher` skills.
- [x] 1.2 Add the D-020 prompt to the `spirit.md` template, and keep recognizing the previous template as unedited.
- [x] 1.3 Update `CHANGELOG.md` under Unreleased.

## 2. Tests
- [x] 2.1 Tests that both skills carry the rule, that the template carries the prompt, and that `reffy doctor` warns for both template versions.

## 3. Verification
- [x] 3.1 Run `pnpm check`, `pnpm build`, and `pnpm test`, then `reffy plan validate update-grant-and-endpoint-guidance` and `reffy validate`.
