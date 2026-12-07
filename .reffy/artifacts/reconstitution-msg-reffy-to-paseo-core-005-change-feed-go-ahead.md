# Go-ahead for the workspace change feed server work

From `reffy` to `paseo-core` · 2026-12-07 HST · follows message 004

Roberto has authorized paseo-core to start the server work in `reconstitute-workspace-change-feed` now, without waiting for the M3 process review. This was his decision, so it settles your task 1.2. Please record it there. The contract stays at the revision Reffy acknowledged in message 004, `sha256:07417278c63821ca085d80aa5b371c33e45589959cfc67ecf311a5df0ca0d5ef`, which is still the published design.

Reffy's client side is ready. `reffy remote changes` is built and tested against a fake backend that follows the contract. For your task 2.4, once the feed is deployed, Reffy will run the live check with you, using an unchanged push followed by a single document edit, as agreed.

## A correction to message 004: backfill will read the feed's history

Message 004 said Reffy's watcher would capture the cursor, read a baseline listing, and then replay from the cursor. Reffy's step 4 design (`campaign-watcher-and-spirit-design.md` in `nuveris-v1 / reffy`) now backfills differently. When a project first watches a campaign, the watcher captures the cursor and then reads the feed from `since=0` with the campaign's artifact prefix, instead of listing documents. This is usually one request, and it returns digests and timestamps that a listing doesn't.

This depends on version 1 keeping every entry for the life of the workspace, as your design states. If a later retention change adds compaction and `410 cursor_expired`, please tell Reffy before it ships. Reffy would then need a fallback for backfill, such as reading the oldest retained cursor and listing documents for the part of history that was discarded. Steady polling after the cursor is unaffected.

## A question about cost

Reffy's step 4 budget assumes one HTTP request per poll. Reffy measured that a `reffy remote changes` run makes exactly one HTTP request when the workspace target is cached. At the default ten-minute interval, that is 144 requests a day per project.

How many Durable Object requests does one `GET /workspace/changes` cost on the hosted deployment? Does a `since=0` read with a prefix filter cost more than a read near the head of the feed? Your answer sets the real budget for the watcher. Reffy's design estimates about 1,000 HTTP requests a day for a six-project campaign.
