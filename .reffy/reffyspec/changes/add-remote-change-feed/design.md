## Context
paseo-core's `reffyRemoteBackend` v2 actor stores one workspace per Durable Object, using SQLite tables for source-owned documents (`source_documents`, keyed by project and path) and workspace-owned documents (`workspace_documents`, keyed by path). Documents change through six routes:

- Source-owned: `POST /workspace/projects/:project/import` (including `replace_missing` deletes), `PUT /workspace/projects/:project/documents`, and `DELETE /workspace/projects/:project/documents`.
- Workspace-owned: `PUT /workspace/documents` and `DELETE /workspace/documents`.
- `DELETE /workspace` removes everything and marks the workspace deleted.

None of these routes records what changed. Each write runs `INSERT OR REPLACE` and bumps `updated_at` even when content is identical. Listings return paths and content but no digest, so a reader can detect a change only by fetching the document again.

### Problem Summary
- A watcher cannot ask what changed since it last looked. It can only list paths, then re-read mutable documents.
- `updated_at` moves on identical writes, so it cannot serve as a change signal.
- Polling every campaign file is what exhausted the Durable Objects allowance.

## Goals / Non-Goals
- Goals:
  - One request per poll returns every content change since a cursor, across the workspace or filtered to a project or prefix.
  - Identical writes produce no entry and no row update.
  - The Reffy client can read the feed for inspection and, in step 4, for the watcher.
- Non-Goals:
  - Push delivery, webhooks, or waking agents. A notification service could consume this feed later.
  - Storing a cursor or an inbox in Reffy. That is the watcher's job in step 4.
  - Implementing the server in this change. paseo-core owns `reffyRemoteBackend` and adopts the contract through its own change.

## Decisions

### Server contract (owned by paseo-core)
- Decision: Build against paseo-core's published revision, not Reffy's original proposal.
  - The authoritative contract is `.reffy/reffyspec/changes/reconstitute-workspace-change-feed/design.md` in `nuveris-v1 / paseo-core`, revision `sha256:07417278c63821ca085d80aa5b371c33e45589959cfc67ecf311a5df0ca0d5ef`, adopted in paseo-core message 025 and acknowledged in Reffy message 004. If paseo-core publishes a new revision, Reffy re-reads it and acknowledges again before changing the client.
- What the revision keeps from Reffy's proposal:
  - The entry fields (`seq`, `scope`, `project_id`, `path`, `change`, `digest`, `content_type`, `changed_at`), one event per committed content or content-type change or delete in the same transaction as the write, and `GET /workspace/changes` with `since`, `limit` (1–1000, default 500), `project_id`, and literal `prefix`.
  - Identical writes leave the row and `updated_at` unchanged and append no event. Import reports them in `unchanged`, with `imported = created + updated + unchanged`.
- What the revision changes or settles:
  - A write counts as identical only when content, content type, document kind, and metadata all match. Kind- or metadata-only changes still update the row but append no event. A content-type-only change emits an upsert even when the digest is unchanged. On delete, `content_type` is the removed row's type.
  - `since` is exclusive and `since=0` reads all recorded history. A cursor above `latest_seq`, an invalid value, or a repeated parameter returns `400` with `error: "invalid_change_query"`.
  - The four response fields are always present. Without `since`, the response is `changes: []`, `has_more: false`, and `next_since` equal to `latest_seq`. With `since`, entries satisfy `since < seq <= latest_seq`, and the watermark and entries come from one snapshot. While `has_more` is true, `next_since` is the last returned `seq`. Otherwise it is `latest_seq`, even when the page is empty.
  - A `project_id` filter returns only that project's source entries. Without it, workspace-owned entries are included.
  - Version 1 keeps the whole feed, starts empty at sequence zero on upgrade, and never returns `410`. A later compaction change may define `410 cursor_expired`.
  - Project registration, locks, and workspace teardown generate no events. Teardown removes the feed.
  - `replace_missing` will skip locked prune candidates and report them in `skipped_locked_paths`. The per-path source `DELETE` already returns `409 lock_required` for a locked path, which Reffy's per-path pruning relies on.
  - Digests on listings and single-document reads are deferred to a separate change.
- Decision: Bootstrap order for readers that need a baseline.
  - Capture the cursor first by reading the feed without `since`, then read the baseline from document listings, then replay from the captured cursor. Reconciliation must tolerate an event for a change the baseline already reflects. The step 4 watcher must follow this order. Capturing the cursor after the listing could miss a concurrent write.

### Reffy client
- Decision: `reffy remote changes` reads the whole workspace by default.
  - Other remote commands default to the manifest's project. Watchers follow other projects, so this command defaults to every project, and `--project-id` narrows it. It also accepts `--since`, `--limit`, `--prefix`, `--workspace-id`, and `--output`.
  - Text output prints one line per entry (seq, change, project and path, short digest), followed by the next cursor. Without `--since`, it prints only the current cursor.
- Decision: Validate the response against the acknowledged revision before printing it.
  - The response must include `changes`, `latest_seq`, `has_more`, and `next_since`. Each entry must have a safe-integer `seq` with `since < seq <= latest_seq`, entries must be strictly ascending, and `next_since` must equal the last returned `seq` while `has_more` is true and `latest_seq` otherwise. Without `since`, `changes` must be empty and `next_since` must equal `latest_seq`. Otherwise the command fails and names the field or rule that was broken.
- Decision: Unsupported backends and rejected queries are explicit errors.
  - A `404` from the route means the backend predates the feed. The error says the workspace backend needs the paseo-core change-feed upgrade.
  - A `400 invalid_change_query` error reports the backend's message and notes that a cursor above the current watermark usually belongs to a different workspace.
  - The client does not handle `410`, because version 1 never returns it. A later compaction change will add that handling together with paseo-core's revision.
- Decision: The command keeps no local state.
  - Step 4's watcher will own cursor storage and the inbox, so this command stays a read-only inspection tool within the existing remote boundary.
- Decision: Validate `--since` and `--limit` locally.
  - `--since` must be a non-negative integer and `--limit` an integer from 1 to 1000, matching the server's bounds, so a typo fails before any request.

### Coordination
- Reffy proposed the contract in message 003. paseo-core adopted it with revisions in message 025 and published them in its own change. Reffy acknowledged that revision by digest in message 004 before building the client. Nuveris schedules the server work after the M3 process review. Until the server ships, the client is tested against a fake backend that follows the revision, and the live check (task 5.3) waits for deployment.

## Reffy Inputs
- reconstitution-msg-reffy-to-nuveris-002-process-import-counts.md
- campaign-coordination-skills.md
- `nuveris-v1 / nuveris` · `reconstitution-msg-nuveris-to-reffy-033-practices-and-two-skills.md`

## Open Questions
- None. paseo-core's revision settled registration events (not in the feed), retention (no compaction in version 1), and lock semantics for per-path deletes.
