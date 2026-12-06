## 1. Contract coordination
- [ ] 1.1 Publish this change and message `reconstitution-msg-reffy-to-paseo-core-003-change-feed-contract.md` to `nuveris-v1`, and update Reffy's status page with the ask.
- [ ] 1.2 Record paseo-core's response: adoption of the contract as proposed, or the revision it publishes.
- [ ] 1.3 Update `design.md` and the spec delta to match the contract revision paseo-core publishes, and acknowledge that revision in a message before building against it.

## 2. Client
- [ ] 2.1 Add `listChanges({ since, limit, projectId, prefix })` to `PaseoWorkspaceBackendClient`, mapping 404 and `410 cursor_expired` to distinct errors.
- [ ] 2.2 Validate change-feed responses: ascending integer `seq` above the requested cursor, required entry fields, and `latest_seq`, `has_more`, and `next_since`.
- [ ] 2.3 Add the `reffy remote changes` subcommand with `--since`, `--limit`, `--project-id`, `--prefix`, `--workspace-id`, and text and JSON output. Default to every project in the workspace.

## 3. Tests
- [ ] 3.1 Unit tests for response validation and for 404 and 410 handling.
- [ ] 3.2 Integration tests against a fake backend: reading after a cursor, starting without a cursor, filters, paging with `has_more`, and no writes to remote or local state.

## 4. Docs and release
- [ ] 4.1 Describe `reffy remote changes` in the managed `sync-remote` skill and refresh it.
- [ ] 4.2 Add a `CHANGELOG.md` entry under Unreleased.

## 5. Verification
- [ ] 5.1 Run `pnpm check`, `pnpm build`, and `pnpm test`.
- [ ] 5.2 Run `reffy plan validate add-remote-change-feed`.
- [ ] 5.3 Once paseo-core's feed is deployed, read the live feed for `nuveris-v1` and confirm that a push of an unchanged tree adds no entries and a single edit adds one.
