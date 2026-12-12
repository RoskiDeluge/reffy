# Let campaign orchestrators observe participant messages

## Why

Logical Assembly missed acknowledgements sent directly between participants and had to list each project's remote artifacts to reconstruct what had happened. The watcher already receives those entries from the workspace change feed.

## What Changes

- Record messages sent between participants as observed activity in the orchestrator's inbox. Keep direct and broadcast messages in the normal work queue.
- Show observed activity with `campaign inbox --observed`. Support existing show and acknowledge commands by number or reference.
- Include observed messages in the orchestrator's first `--backfill all` and in the existing history scan for newly watched projects when that mode applies.
- Keep the same feed requests. Reading full message metadata requires one document read per newly observed, uncached revision with the current backend.

## Impact

- Affected capability is `campaign-watch`, including its command documentation and regression tests.
- The contract status view and replay for campaigns that have already completed backfill are outside this change.

## Campaign

reconstitution-phase-2

## Reffy References

- `campaign-orchestrator-message-visibility.md` – the incident reported in `nuveris/008` and the feed metadata available to the watcher.
- `campaign-watcher-and-spirit-design.md` – the watcher request budget, inbox behavior, and message cache.
