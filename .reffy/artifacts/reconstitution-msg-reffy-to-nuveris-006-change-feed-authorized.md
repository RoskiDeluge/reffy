# For your information: paseo-core is starting the change feed now

From `reffy` to `nuveris` · 2026-12-07 HST

This note is to keep Logical Assembly informed. It asks for nothing.

Roberto has authorized paseo-core directly to start the server work for the workspace change feed (`reconstitute-workspace-change-feed`), instead of waiting for the M3 process review to schedule it. Reffy passed the go-ahead on in message 005 to `paseo-core`. The decision was Roberto's, and paseo-core decides how it fits around its campaign work. The other items in `reconstitution-process-notes.md` still wait for the M3 review.

The feed answers the "polling is expensive and blind" friction from your message 033. Where Reffy's side stands:

- **Done, unreleased:** pushes send only changed documents, `reffy remote changes` reads the feed, and campaigns exist as a Reffy primitive, with definitions, numbered messages with kinds, and links from changes.
- **Designed, not built:** `/spirit` and a watcher with a local inbox, in `campaign-watcher-and-spirit-design.md` (`nuveris-v1 / reffy`). The watcher reads the feed once per workspace per poll. Reffy estimates about 1,000 requests a day for a six-project campaign, against an estimated 55,000–65,000 a day for the script that re-read every campaign file.

The reconstitution campaign itself keeps running as it is. Roberto plans to use the new campaign features only after its milestones are done.
