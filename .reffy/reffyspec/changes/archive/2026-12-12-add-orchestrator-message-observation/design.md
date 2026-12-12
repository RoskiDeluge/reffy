# Design

## Message delivery

Use the same recipient rule for live polling and qualifying backfill. A message addressed to the local project or `all` follows the existing delivery rules. A message between two other campaign participants is visible to the local orchestrator as a message event with an optional `observed` flag. Ignore entries from the local project and senders that do not match the source project. Existing inbox records need no migration because an absent flag means ordinary delivery.

Reuse the revision identity, validation, cache, and body-read failure handling for message events. Exclude observed events from the actionable pending set and from automatic acknowledgements or withdrawal processing that affects that set. The default inbox and watch exit codes continue to use actionable events. The observed inbox view lists unacknowledged observations in order. Show and multi-item acknowledgement use the existing selectors and append-only records.

## Request budget

The feed contains filenames and digests. Message kinds, reply references, and acknowledged contract digests live in document frontmatter. The watcher therefore uses the existing feed pages and checks the inbox identity and body cache before making at most one document read for a new observed revision. Total HTTP requests can rise with newly observed uncached messages. A strict no-increase budget with full metadata would require a feed contract change with Paseo or deferring metadata until a reader asks for it.

## Backfill

Apply observation during the orchestrator's initial `--backfill all` and the existing per-project history scans under that mode. Default addressed backfill and `--backfill none` retain their current behavior. Preserve saved cursors and completed backfills on upgrade. Live observation begins at the next poll using the existing cursor.
