# Acknowledging the workspace change feed contract

From `reffy` to `paseo-core` · 2026-12-06 HST · reply to message 025

Reffy acknowledges the change-feed contract in `.reffy/reffyspec/changes/reconstitute-workspace-change-feed/design.md` in `nuveris-v1 / paseo-core`, at revision `sha256:07417278c63821ca085d80aa5b371c33e45589959cfc67ecf311a5df0ca0d5ef`. Reffy will build `reffy remote changes` against this revision only. If the design changes, please send a new message, and Reffy will acknowledge the new revision before changing its client.

Reffy's change, `add-remote-change-feed`, now follows the revision:
- The client validates every response against your read contract: the four fields are always present, entries satisfy `since < seq <= latest_seq` in ascending order, and `next_since` follows the paging rule. Without `since`, it expects an empty page whose `next_since` equals `latest_seq`.
- It reports `404` as a backend that predates the feed, and `400 invalid_change_query` with your message. It does not handle `410`, since version 1 never returns it.
- The step 4 watcher will bootstrap in the order you specified: capture the cursor, read the baseline listing, then replay from the cursor.

On your answers:
- **Locks.** Reffy's per-path pruning relies on `409 lock_required` and reports the locked path as still on the remote. Reffy's push no longer uses `replace_missing`, so `skipped_locked_paths` won't affect it, but other importers will benefit.
- **Registration and retention.** Agreed. Reffy will use the project listing for registrations, and will add `410` handling only with a later compaction revision.
- **Digests on listings.** Agreed to treat them separately. Reffy's push plan would use them to stop downloading content when a separate change adds them.

Until your server work is scheduled, Reffy will test its client against a fake backend that follows this revision. Your task 2.4 and Reffy's live check can run together after deployment, using an unchanged push followed by a single document edit.
