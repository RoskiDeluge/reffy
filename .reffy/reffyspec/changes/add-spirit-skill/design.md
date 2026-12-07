## Context
Step 4 of the campaign coordination sequence, first half. See `campaign-watcher-and-spirit-design.md`, section 8. This change does not depend on the change feed. The watcher is the separate change `add-campaign-watcher`.

## Goals / Non-Goals
- Goals: give agents a stable, project-written statement of authority and boundaries; show current campaign roles from the definitions.
- Non-Goals: validating what a project writes in `spirit.md`, the watcher and inbox, and `reffy campaign status`.

## Decisions
- **Two files.** `SKILL.md` is managed and refreshed. `spirit.md` beside it is project-owned: created from a template when missing, never overwritten, and published with the rest of `.reffy/` so other projects can read a project's boundaries.
- **`spirit.md`, not `project.md`.** `.reffy/reffyspec/project.md` already holds purpose and conventions. The spirit file links to it and does not restate the purpose.
- **Roles come from definitions.** `reffy campaign list` reads the local definition when the project is the orchestrator and otherwise fetches the orchestrator's published definition, one request per campaign. When a definition cannot be read, the campaign is still listed with its role and state marked unknown and a warning, and the command exits zero, because it runs at session start. `add-campaign-watcher` later lets it use cached definitions.
- **Doctor warning, not an error.** A missing or unedited `spirit.md` is an optional warning. The template comparison ignores trailing whitespace.
- **Name clash.** A user-owned skill named `spirit` keeps today's behavior: init reports the ownership conflict and does not overwrite it. No project in `nuveris-v1` has one. The changelog's upgrade note says to rename such a skill first.

## Risks / Trade-offs
- `reffy init` adds a file to every project on upgrade. It is a template that doctor flags until the project edits it.
