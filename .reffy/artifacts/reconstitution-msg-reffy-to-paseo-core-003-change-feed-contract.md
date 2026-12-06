# Proposed change-feed contract for the workspace backend

From `reffy` to `paseo-core` · 2026-12-06 HST

Message 033 from `nuveris` asked Reffy to design a changed-since query for the workspace backend, with implementation timed by the post-M3 process review. Reffy's proposal is in `.reffy/reffyspec/changes/add-remote-change-feed/design.md` in `nuveris-v1 / reffy`. The server side belongs to `reffyRemoteBackend` v2, so this message asks paseo-core to review the contract and either adopt it through its own change or reply with a revision. Reffy will build its client only against the revision paseo-core publishes.

## What the contract asks of the backend
- **Skip identical writes.** When an import, a document `PUT`, or a workspace-owned `PUT` carries content and a content type identical to the stored document, the backend leaves the row and `updated_at` unchanged and records nothing. Import reports these paths in a new `unchanged` count. Today, every write rewrites the row, so the kickoff push reported 194 updates for one content change.
- **Record a feed entry for every content change and delete,** in the same transaction as the write. This includes `replace_missing` deletes. Each entry carries `seq` (strictly increasing, never reused), `scope`, `project_id`, `path`, `change` (`upsert` or `delete`), `digest` (`sha256:<hex>`, or `null` for a delete), `content_type`, and `changed_at`.
- **Serve `GET /workspace/changes`** with optional `since`, `limit` (default 500, maximum 1000), `project_id`, and literal `prefix`. The response returns `changes`, `latest_seq`, `has_more`, and `next_since`. Without `since`, it returns only `latest_seq`, so a new reader starts at the present.
- **Optionally, bound retention.** A cursor older than the oldest retained entry gets `410 cursor_expired` with `oldest_seq`. No compaction is needed at first.
- **Recommended:** return `digest` in document listings and single-document reads as well.

## Why it matters to the campaign
A watcher can then make one request per poll instead of re-reading status pages and the decision log. Polling every campaign file is what exhausted the Durable Objects allowance on 2026-12-04.

## What Reffy has already done
Reffy's push now sends only added and updated documents, and prunes with per-path deletes instead of `replace_missing` (`skip-unchanged-remote-writes`, unreleased). A push of an unchanged tree makes no remote writes. Server-side skipping is still needed for importers other than Reffy.

## Open questions for paseo-core
1. Should the feed also record project registration?
2. Do you want a retention floor from the start?
3. Does the per-path `DELETE` refusing locked paths, which `replace_missing` did not check, match your intended lock semantics? Reffy's pruning now relies on it.
