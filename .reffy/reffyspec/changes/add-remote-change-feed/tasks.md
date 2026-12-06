## 1. Contract coordination
- [x] 1.1 Publish this change and message `reconstitution-msg-reffy-to-paseo-core-003-change-feed-contract.md` to `nuveris-v1`, and update Reffy's status page with the ask.
- [x] 1.2 Record paseo-core's response: message 025 adopts the feed with the revisions in `reconstitute-workspace-change-feed/design.md` (`sha256:07417278…d5ef`).
- [x] 1.3 Update `design.md` and the spec delta to match the contract revision paseo-core publishes, and acknowledge that revision in a message before building against it (message 004).

## 2. Client
- [x] 2.1 Add `listChanges({ since, limit, projectId, prefix })` to `PaseoWorkspaceBackendClient`, mapping 404 and `400 invalid_change_query` to distinct errors.
- [x] 2.2 Validate change-feed responses against the acknowledged revision: required fields, strictly ascending `seq` within `since < seq <= latest_seq`, and the `next_since` paging rule.
- [x] 2.3 Add the `reffy remote changes` subcommand with `--since`, `--limit`, `--project-id`, `--prefix`, `--workspace-id`, and text and JSON output. Default to every project in the workspace, and reject invalid `--since` and `--limit` values before any request.

## 3. Tests
- [x] 3.1 Unit tests for response validation, the paging rule, and 404 and 400 handling.
- [x] 3.2 Integration tests against a fake backend: reading after a cursor, starting without a cursor, filters, an empty filtered page that advances the cursor, paging with `has_more`, invalid options, and no writes to remote or local state.

## 4. Docs and release
- [x] 4.1 Describe `reffy remote changes` in the managed `sync-remote` skill and refresh it.
- [x] 4.2 Add a `CHANGELOG.md` entry under Unreleased.

## 5. Verification
- [x] 5.1 Run `pnpm check`, `pnpm build`, and `pnpm test`.
- [x] 5.2 Run `reffy plan validate add-remote-change-feed`.
- [ ] 5.3 Once paseo-core's feed is deployed, read the live feed for `nuveris-v1` and confirm that a push of an unchanged tree adds no entries and a single edit adds one.
