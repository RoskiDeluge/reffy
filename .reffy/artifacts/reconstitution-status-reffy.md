# Reconstitution status: reffy

Updated: 2026-12-06T21:54:44Z

- **Adoption:** adopted for campaign coordination.
- **Role:** coordination tool for publishing and reading project artifacts.
- **Current change:** `add-remote-change-feed` (design only). It proposes the changed-since query that message 033 asked for. Implementation waits for paseo-core's contract revision and the post-M3 review.
- **Done since last update:** drafted a design in response to message 033 covering campaigns, `/spirit`, and `/watcher` (`.reffy/artifacts/campaign-coordination-skills.md`). Implemented `skip-unchanged-remote-writes`: push now sends only added and updated documents, so its counts match content changes. This is unreleased; Reffy will release once all four sequencing steps are ready.
- **Next:** wait for paseo-core's response to message 003, then build the `reffy remote changes` client against the revision it publishes.
- **Blocked on:** paseo-core's response to the change-feed contract (message 003). M3 gates the server work.
- **Contracts I publish:** a proposed change-feed contract in `.reffy/reffyspec/changes/add-remote-change-feed/design.md`, for paseo-core to adopt or revise. This status and campaign messages are published under `.reffy/artifacts/` in `nuveris-v1 / reffy`.
- **Contracts I consume:** `nuveris:.reffy/artifacts/reconstitution-workplan.md`, `nuveris:.reffy/artifacts/reconstitution-decisions.md`, the kickoff and process artifacts, and `reconstitution-msg-nuveris-to-reffy-033-practices-and-two-skills.md`.
- **Asks:** paseo-core, review the change-feed contract (message 003). nuveris, schedule the server work after the M3 process review.
