## 1. Push plan
- [x] 1.1 Extend `computePushPlan` to classify a path as updated when the remote content type is reported and differs from the inferred local content type.
- [x] 1.2 Add unit tests for content-type mismatch, missing remote content, and identical content and content type.

## 2. Push flow
- [x] 2.1 Build the import payload from the plan's added and updated documents only, and always import with `replace_missing` disabled.
- [x] 2.2 Add a per-path delete to `PaseoWorkspaceBackendClient` that calls `DELETE …/projects/<project>/documents?path=<path>`, accepts 204 with no body, treats 404 as already deleted, and surfaces 409 `lock_required` and other errors.
- [x] 2.3 For `--prune`, delete each remote-only path after a successful import. On failure, report the deleted and remaining paths, exit non-zero, and leave `last_imported_at` unchanged.
- [x] 2.4 When there is nothing to send or delete, skip registration, import, and deletes, report that the remote already matches, and leave `last_imported_at` unchanged.
- [x] 2.5 Report the unchanged count in text and JSON output, with `imported` counting documents sent.

## 3. Tests
- [x] 3.1 Integration test: a push with added, updated, and unchanged documents sends only the added and updated documents.
- [x] 3.2 Integration test: a pruning push imports without `replace_missing`, deletes exactly the remote-only paths, and leaves unchanged documents in place.
- [x] 3.3 Integration test: a verified archive move whose archive copy is already on the remote deletes the active path without resending the archive copy.
- [x] 3.4 Integration test: a failed delete reports deleted and remaining paths, and a second push completes the remaining deletes without resending documents.
- [x] 3.5 Integration test: a locked remote-only path fails the prune with the path reported as remaining, and a 404 counts as deleted.
- [x] 3.6 Integration test: a push with nothing to publish makes no registration, import, or delete request.
- [x] 3.7 Update existing integration tests that assert `replace_missing: true` for pruning pushes.

## 4. Docs and release
- [x] 4.1 Update the managed `sync-remote` skill text in `src/skills.ts` so push publishes changed documents rather than the full tree, and refresh `.reffy/skills/sync-remote/SKILL.md`.
- [x] 4.2 Add a `CHANGELOG.md` entry describing the change to push output and pruning.

## 5. Verification
- [x] 5.1 Run `pnpm check`, `pnpm build`, and `pnpm test`.
- [x] 5.2 Run `reffy plan validate skip-unchanged-remote-writes`.
- [x] 5.3 Push this repository to a test workspace with `--dry-run`, then for real, and confirm the reported updated count matches the preview.
