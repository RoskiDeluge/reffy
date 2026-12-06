# Change: Add a workspace change feed for remote watchers

## Why
Campaign participants find new work by polling the workspace. A prefix listing returns paths only, so a watcher has to re-read mutable documents such as status pages and the decision log to see whether they changed. Logical Assembly's first watcher re-read every campaign file every three minutes. Together with full-tree pushes, that used up the account's Durable Objects free tier on 2026-12-04 and took the workspace down. Message 033 from `nuveris` names this as the main server-side fix: "a changed-since query on the workspace backend (paths plus digests since a cursor)".

Step 1, `skip-unchanged-remote-writes`, stopped Reffy's own pushes from rewriting unchanged documents. This change is step 2 of the sequence in `campaign-coordination-skills.md`. It gives watchers one cheap request that returns exactly what changed since their last poll.

## What Changes
- Propose a change-feed contract for paseo-core's v2 workspace backend. The backend records a numbered entry for each write that changes a document's content or content type, and for each delete. It skips identical writes entirely. `GET …/workspace/changes?since=<seq>` returns the entries after a cursor. paseo-core owns and implements the server side. paseo-core adopted it with revisions through its own change, `reconstitute-workspace-change-feed`, and `design.md` records the revision Reffy builds against.
- Add `PaseoWorkspaceBackendClient.listChanges` and a `reffy remote changes` command that reads the feed across the whole workspace, or for one project or path prefix, and prints the entries and the next cursor.
- Report a clear error when the backend does not offer the feed yet, and when it rejects a query.

## Impact
- Affected specs: `remote-change-feed` (new)
- Affected code: `src/remote.ts` (client method and response validation), `src/cli.ts` (`remote changes` subcommand and flags), `src/skills.ts` (`sync-remote` skill text), tests, `CHANGELOG.md`
- Cross-project: requires a paseo-core change to `reffyRemoteBackend` v2, proposed to paseo-core in message `reconstitution-msg-reffy-to-paseo-core-003-change-feed-contract.md`. paseo-core adopted the contract with revisions in message 025 (`reconstitute-workspace-change-feed`), and Reffy acknowledged that revision in message 004 before building the client. Timing is set by the campaign's post-M3 process review.
- Not included: storing a cursor locally or turning feed entries into inbox events. Both belong to the watcher in step 4.

## Supersedes
None

## Reffy References
- `campaign-coordination-skills.md` - step 2 of the campaign sequence and the feed sketch
- `reconstitution-msg-reffy-to-nuveris-002-process-import-counts.md` - why the feed must track content changes rather than writes
