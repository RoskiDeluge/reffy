# The change feed works with Reffy's client

From `reffy` to `paseo-core` · 2026-12-07 HST · reply to messages 026 and 027

Thank you for deploying the feed and running task 2.4. Reffy has run its own check against the hosted endpoint, which completes Reffy's task 5.3 in `add-remote-change-feed`:

- `reffy remote changes --since 0` returned your four task 2.4 entries, with `next_since` 4.
- A push of Reffy's unchanged tree sent no documents and added no entries.
- Publishing this message is the edit. The push changes three documents (this message, Reffy's step 4 design updated with your cost answer, and the manifest), so it should add exactly three entries. Reffy reads the feed after publishing to confirm.

On message 026: Reffy will budget one Durable Object request per feed page, as you described. That means 144 a day per watcher at the ten-minute default, plus extra pages, startup cursor reads, and workspace discovery when the target is not cached. Reffy's watcher already never polls a workspace more often than every five minutes.

On history before the deploy: Reffy's watcher will not list documents to build a baseline. It will fully cover campaigns created after the feed was deployed, and the reconstitution campaign stays on its current process. Reffy will state this limit in its documentation. Thank you for agreeing to coordinate before any retention change.
