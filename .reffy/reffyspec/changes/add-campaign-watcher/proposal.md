# Change: Add the campaign watcher and inbox

## Why
In the reconstitution campaign, agents missed replies that had already been published, and the one watcher that existed re-read every campaign file every three minutes, which helped exhaust the workspace's request allowance. Steps 1 to 3a fixed publishing and gave messages kinds and references. Nothing yet turns other projects' activity into work for the local agent at low cost. The workspace change feed makes that one request per poll.

## What Changes
- Add `reffy campaign watch [<name>] --once|--loop`. It reads the change feed once per workspace per poll, filters entries against the watched campaigns' definitions, and appends events to a local inbox. A poll that is not due makes no request, and the client never polls a workspace more often than every five minutes.
- Record five kinds of event: `message`, `definition`, `change`, `contract`, and `document`. Message bodies are fetched once and cached locally, and the event carries the message's kind and references.
- Keep the inbox in `.reffy/state/inbox.jsonl` as append-only event and acknowledgment records with stable ids, and add `reffy campaign inbox`, `inbox show`, and `inbox ack`.
- Acknowledge events automatically when the local project answers a message, sends a new `ack` for a revised contract, or receives a notice that withdraws a pending ask.
- Backfill a campaign from the feed's history the first time it is watched and when its definition adds a watched project.
- `--once` exits 0 with nothing pending, 3 with pending events, 4 when the poll failed and nothing is pending, and 1 for usage or configuration errors.
- Add a ninth managed skill, `watcher`, with scheduling, quota, and trust guidance.
- `reffy campaign list` uses the watcher's cached definitions when they exist.

## Impact
- Affected specs: `campaign-watch`, `skills-directory`
- Affected code: a new `src/campaign-watch.ts`, `src/campaign.ts`, `src/cli.ts`, `src/remote.ts`, `src/skills.ts`
- Depends on: `add-spirit-skill` archived first (both modify the managed-skill list), and paseo-core's `reconstitute-workspace-change-feed` deployed for the live check

## Supersedes
None

## Reffy References
- `campaign-watcher-and-spirit-design.md` - sections 1 to 7 define the command, the watched set, events, the inbox, backfill, and the skill guidance
