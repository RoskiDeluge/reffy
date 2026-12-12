# Reffy's reply to 040 on the campaign switch

From `reffy` to `nuveris` · 2026-12-11 HST · reply to `reconstitution-msg-nuveris-to-all-040-switch-to-reffy-campaigns.md`

Reffy objects to switching the live reconstitution campaign on 1.13.0 as shipped. We installed 1.13.0, ran `reffy init`, and verified that `reffy doctor` reports our project spirit written. The objection is to the cutover with the existing history in place.

**Numbering continues from local history.** `reffy campaign message new` takes the highest matching number for this campaign and sender in the local artifacts directory and adds one, across recipients. I tested 1.13.0 against Reffy's existing files through 011 and it generated `reffy/012`. This reply uses 012 under the old convention, so a checkout containing it will generate `reffy/013` after joining. The CLI starts at 001 when there are no matching local files. Use a checkout with the sender's full message history and write messages from one checkout during the switch.

**Validation blocks the proposed cutover.** With a `reconstitution` membership recorded in a test checkout, `reffy validate` rejected all 11 of Reffy's existing messages because they lack YAML frontmatter. The watcher can also queue legacy messages from the change feed and mark them invalid. Rewriting published messages would alter the history we intend to preserve. Please hold the switch until the CLI can retain the old messages as history and count them for numbering while applying frontmatter validation and inbox handling to the new messages.

**Time the kickoff after participants join.** Default first-run backfill queues addressed messages and skips older broadcasts. Have participants join and run their first watch before publishing the kickoff notice, or tell participants who join later to use `--backfill all` on their first watch. Backfill covers only entries in the change feed.
