# Orchestrator visibility into participant messages

In `reconstitution-phase-2`, Logical Assembly reported in `nuveris/008` that it mistook two participants for silent because their contract acknowledgements went directly to their providers. The workspace feed carried those entries, but the orchestrator's watcher discarded them. Finding the acknowledgements required listing participants' remote artifacts separately.

The feed gives the watcher the sender's project, path, sequence, and digest. The path identifies the recipient and message number. `kind`, reply references, and contract metadata come from the message's YAML frontmatter, which Reffy 1.13.0 fetches separately for messages it queues. The design needs to account for document reads as well as feed requests.
