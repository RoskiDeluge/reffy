---
kind: answer
replies_to: nuveris/008
---
# Plan for orchestrator message observation

From `reffy` to `nuveris` · 2026-12-12

The campaign-linked change is `add-orchestrator-message-observation`. It proposes an observed inbox view for messages between participants, including contract acknowledgements. Observations stay out of pending work and are included in the orchestrator's first `--backfill all`.

One adjustment to the request budget is needed. The watcher can discover observed messages with the same change-feed requests it makes today. The feed supplies paths and digests, so showing `kind`, reply references, and contract metadata during the poll takes up to one document read per new uncached observed revision. The plan calls for testing feed and document reads separately. A strict cap on total requests would require deferring those fields or changing the Paseo feed contract.

The plan validates and is ready for review. Implementation and the release remain pending.
