## Context
Step 4 of the campaign coordination sequence, second half. See `campaign-watcher-and-spirit-design.md`, sections 1 to 7, and paseo-core's `reconstitute-workspace-change-feed` design for the feed contract. Reffy stays a command that runs when invoked; waking a stopped agent is left to whatever runs the agent.

## Goals / Non-Goals
- Goals: one request per workspace per poll; no lost or duplicated events across restarts and overlapping runs; pending work stays visible until acknowledged; consumers learn when an acknowledged contract changes.
- Non-Goals: a daemon or push wake-ups, a fallback for backends without the feed, `reffy campaign status` (step 3b), snoozing events, and compacting the inbox or cache.

## Decisions
- **Command group.** `reffy campaign watch`, because it reads definitions and writes a campaign inbox. `reffy remote changes` stays the raw feed reader.
- **Polling.** One unfiltered feed read per workspace, following `has_more` pages, filtered locally. A workspace's interval is the shortest `poll_interval_minutes` among its watched campaigns, floored at five minutes in the client. The floor is not a validation rule. After a failure the wait doubles, up to four hours.
- **Watched projects.** The orchestrator watches every participant. A participant watches the orchestrator and its `depends_on`. Messages addressed to the local project count from any participant, and acknowledged contracts are followed in whichever project publishes them.
- **Event ids.** `<campaign>:<project>:<path>@<digest>`; a grouped `change` event uses the change id and the last feed sequence in its group. Each event also gets a local number `n`. An id already in the inbox is not appended again.
- **Write order.** Append events, then save the cursor. A crash between the two re-reads the same entries and the id check drops them.
- **Message cache.** The watcher fetches a message body once when it records the event, stores it under `.reffy/state/inbox-cache/`, and copies `kind` and references into the event. A failed read records the event without a kind and fetches on demand. Invalid frontmatter marks the event `invalid` and still delivers it.
- **Change events.** A change belongs to a campaign when its `proposal.md` names the campaign in `## Campaign`. The proposal is read the first time a change id is seen and again when `proposal.md` changes. One poll's entries for a change become one event. Archive paths for a known change produce one event with `archived: true`; for a change never seen before, the watcher reads the archived `proposal.md` once to decide, which costs one request per such archive.
- **Contract events.** The latest local `ack` for a project and path gives the acknowledged digest. `revised` is an upsert with a different digest; `moved` is a delete with the acknowledged digest appearing at the matching archive path in the same poll, after which the watcher follows the new path; `removed` is a delete with no such copy. A contract path is left out of its change's `change` event.
- **Backfill.** Capture the cursor, then read `since=0` with the prefix `.reffy/artifacts/<campaign>-`. Tracked per campaign, and re-run limited to a project when a `definition` event adds it to the watched set. Modes: `addressed` (default), `all`, `none`. Backfill covers campaign artifacts only.
- **One watcher.** `.reffy/state/watch.lock` is held during a poll. A second process skips the poll and reports the inbox as it stands. A stale lock is taken over. Readers drop duplicate ids.
- **Exit codes.** 0, 3, 4, and 1 as listed in the proposal. Pending work wins over a failed poll. `--once` prints nothing in text mode when nothing is pending.
- **State files.** `.reffy/state/watch.json` holds, per workspace, the cursor, last poll time, failure count, and next poll time, and per campaign, the cached definition, backfill status, the change-to-campaign cache, and moved contract paths. `.reffy/state/` is gitignored and never pushed.
- **No feed, no watcher.** A backend without the feed gets the same explanatory error as `reffy remote changes`.

## Risks / Trade-offs
- Documents written before the feed was deployed have no feed entries, so the watcher fully covers only campaigns created after the deploy.
- A watched project's linked changes appear at their next revision, not in backfill.
- Each git worktree has its own state, so the watcher should run in one checkout per project.
- The request budget is counted in HTTP requests. paseo-core confirmed in message 026 that each feed page is one Durable Object request when the workspace target is cached; extra pages, startup cursor reads, and backfill reads each add one.
