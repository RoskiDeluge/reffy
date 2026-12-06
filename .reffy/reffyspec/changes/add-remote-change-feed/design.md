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

### Proposed server contract (owned by paseo-core)
- Decision: Append one feed entry per committed content change, in the same storage transaction as the document write.
  - An entry is recorded when a write creates a document, changes its content or content type, or deletes it. This covers all five document routes, including `replace_missing` deletes during import.
  - A write whose content and content type both match the stored document is skipped. The row, `updated_at`, and the feed are all left unchanged. Import reports such paths in a new `unchanged` count, and a single-document `PUT` responds with success and the existing `updated_at`. An `If-Match` precondition is still checked before the identity comparison.
  - Rationale: The feed is only useful if it means "content changed". Skipping identical writes on the server also protects importers other than Reffy, which still send whole trees.
- Decision: Entry shape.
  - `seq`: an integer, strictly increasing within the workspace backend and never reused.
  - `scope`: `source` or `workspace`.
  - `project_id`: the contributing project for source-owned documents, `null` for workspace-owned ones.
  - `path`, `change` (`upsert` or `delete`), `digest` (`sha256:<hex>` of the content for an upsert, `null` for a delete), `content_type`, and `changed_at` (epoch milliseconds, as elsewhere in the backend).
- Decision: Route `GET /workspace/changes`, authenticated like the other workspace routes.
  - `since` (optional): return entries with `seq` greater than this value, ascending. Omitting `since` returns no entries and only `latest_seq`, so a new reader starts at "now" and requests history explicitly with `since=0`.
  - `limit` (optional): default 500, maximum 1000.
  - `project_id` and `prefix` (optional): filters. `prefix` matches literally at any length, as for document listings.
  - Response: `changes`, `latest_seq`, `has_more`, and `next_since`. `next_since` is the `seq` of the last returned entry while `has_more` is true, and `latest_seq` once the reader has caught up. This lets a filtered reader advance past entries that did not match.
- Decision: Retention may be bounded.
  - The backend may drop entries older than a retention floor. A request with a `since` older than the oldest retained entry returns `410` with `error: "cursor_expired"` and `oldest_seq`. The reader then rebuilds its baseline from a document listing and continues from `latest_seq`.
  - No compaction is required in the first version.
- Decision: Digests in listings (recommended, not required).
  - Document listings and single-document reads also return `digest`. A reader could then compare state without downloading content, and Reffy's push plan could later stop fetching every document's content.
- Decision: Existing documents are not backfilled into the feed.
  - The feed starts empty when the backend is upgraded. Readers take their baseline from a listing, as they do today.

### Reffy client
- Decision: `reffy remote changes` reads the whole workspace by default.
  - Other remote commands default to the manifest's project. Watchers follow other projects, so this command defaults to every project, and `--project-id` narrows it. It also accepts `--since`, `--limit`, `--prefix`, `--workspace-id`, and `--output`.
  - Text output prints one line per entry (seq, change, project and path, short digest), followed by the next cursor. Without `--since`, it prints only the current cursor.
- Decision: Validate the response before printing it.
  - Each entry must have an integer `seq` greater than the requested `since`, entries must be in ascending order, and the response must include `latest_seq`, `has_more`, and `next_since`. Otherwise the command fails and names the missing or invalid field.
- Decision: Unsupported and expired cursors are explicit errors.
  - A `404` from the route means the backend predates the feed. The error says the workspace backend needs the paseo-core change-feed upgrade.
  - A `410 cursor_expired` error reports `oldest_seq` and tells the user to rebuild from `reffy remote ls`.
- Decision: The command keeps no local state.
  - Step 4's watcher will own cursor storage and the inbox, so this command stays a read-only inspection tool within the existing remote boundary.

### Coordination
- The campaign practice is that a provider publishes a contract and consumers acknowledge a specific revision before building against it. Here the consumer proposes. Reffy publishes this design and message 003 to paseo-core. paseo-core either adopts the contract or replies with a revision. Reffy implements the client against the revision paseo-core publishes. The orchestrator schedules the server work after the M3 process review.

## Reffy Inputs
- reconstitution-msg-reffy-to-nuveris-002-process-import-counts.md
- campaign-coordination-skills.md
- `nuveris-v1 / nuveris` · `reconstitution-msg-nuveris-to-reffy-033-practices-and-two-skills.md`

## Open Questions
- Should the feed also record project registration and deregistration, so a watcher learns about new participants without a separate listing? This change proposes not to.
- Does paseo-core want a retention floor from the start, or only once the table grows?
