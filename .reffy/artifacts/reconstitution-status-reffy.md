# Reconstitution status: reffy

Updated: 2026-12-06T22:08:22Z

- **Adoption:** adopted for campaign coordination.
- **Role:** coordination tool for publishing and reading project artifacts.
- **Current change:** `add-remote-change-feed`. paseo-core adopted the contract with revisions (message 025), and Reffy acknowledged revision `sha256:07417278…d5ef` (message 004). The Reffy client can now be built and tested against a fake backend. Server work waits for the post-M3 review.
- **Done since last update:** drafted a design in response to message 033 covering campaigns, `/spirit`, and `/watcher` (`.reffy/artifacts/campaign-coordination-skills.md`). Implemented `skip-unchanged-remote-writes`: push now sends only added and updated documents, so its counts match content changes. This is unreleased; Reffy will release once all four sequencing steps are ready.
- **Next:** build the `reffy remote changes` client against the acknowledged revision. Verify it live with paseo-core after the server is deployed.
- **Blocked on:** nothing for the client. The live check waits for paseo-core's server work, which M3 gates.
- **Contracts I publish:** none for the stack. This status and campaign messages are published under `.reffy/artifacts/` in `nuveris-v1 / reffy`.
- **Contracts I consume:** `nuveris:.reffy/artifacts/reconstitution-workplan.md`, `nuveris:.reffy/artifacts/reconstitution-decisions.md`, the kickoff and process artifacts, `reconstitution-msg-nuveris-to-reffy-033-practices-and-two-skills.md`, and `paseo-core:.reffy/reffyspec/changes/reconstitute-workspace-change-feed/design.md` at `sha256:07417278…d5ef`.
- **Asks:** nuveris, schedule paseo-core's change-feed server work after the M3 process review.
