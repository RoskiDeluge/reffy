## 1. State and feed reading
- [ ] 1.1 Add `src/campaign-watch.ts` with the `watch.json` state, the lock, and the due check with the five-minute floor and failure backoff.
- [ ] 1.2 Read the feed per workspace after the cursor, following pages, and save the cursor only after events are appended.
- [ ] 1.3 Resolve the watched set per campaign from the definition and the local role, and cache definitions.

## 2. Events
- [ ] 2.1 `message` events with the body cache, kind and references, `revised`, and `invalid` handling.
- [ ] 2.2 `definition` events, including refreshing the cache, stopping on `closed`, and reporting a deleted definition.
- [ ] 2.3 `change` events: proposal check and cache, re-check on `proposal.md` changes, grouping per poll, and `archived`.
- [ ] 2.4 `contract` events from local `ack` messages: `revised`, `moved` with path following, and `removed`, excluding contract paths from `change` events.
- [ ] 2.5 `document` events for other campaign artifacts from watched projects.

## 3. Inbox
- [ ] 3.1 Append-only inbox records with ids, local numbers, and duplicate dropping on write and read.
- [ ] 3.2 `reffy campaign inbox`, `inbox show`, and `inbox ack`, accepting a number or a message reference, with text and JSON output.
- [ ] 3.3 Automatic acknowledgment from `message new --replies-to`, from a new `ack` message, and from an inbound withdrawing notice.

## 4. Command
- [ ] 4.1 `reffy campaign watch [<name>] --once|--loop` with `--force` and `--backfill`, the exit codes, and quiet text output for `--once`.
- [ ] 4.2 Backfill per campaign from the feed's history, re-run for a project added to the watched set.
- [ ] 4.3 Explanatory error on a backend without the feed.
- [ ] 4.4 Have `reffy campaign list` use cached definitions.

## 5. Skill and docs
- [ ] 5.1 Add the managed `watcher` skill with scheduling, exit-code, quota, and trust guidance, and register the new commands for skill validation.
- [ ] 5.2 Update usage text, the managed instructions' Campaigns section, and `CHANGELOG.md` under Unreleased, stating the two coverage limits.

## 6. Tests
- [ ] 6.1 Unit tests for event matching and ids, contract forms, change grouping, the due check, and backoff.
- [ ] 6.2 Integration tests against a fake backend: first run with each backfill mode, steady polling, a not-due run making no request, paging, a crash between append and cursor save, and overlapping runs.
- [ ] 6.3 Integration tests for the inbox commands, automatic acknowledgments, exit codes, and a backend without the feed.

## 7. Verification
- [ ] 7.1 Run `pnpm check`, `pnpm build`, and `pnpm test`.
- [ ] 7.2 Run `reffy plan validate add-campaign-watcher` and `reffy validate`.
- [ ] 7.3 After paseo-core deploys the feed, run a live check in a test campaign: backfill, a message round trip through the inbox, a revised and an archived contract, and a count of the requests made.
