# Change: Add the spirit skill and campaign list

## Why
In the reconstitution campaign each agent session decided from scratch whether a cross-project request was its project's business, and that judgment drifted. Message 033 from Logical Assembly proposed a `/spirit` skill that holds what a project is, what it owns, and what it never does. The managed skill body is rewritten by `reffy init`, so the project-written part needs its own file. Campaign roles change, so they are read from campaign definitions instead of being written into that file.

## What Changes
- Add an eighth managed skill, `spirit`. Its `SKILL.md` tells the agent to read the project's spirit at the start of a session and before a cross-project decision, then to act locally, ask a dependency, refer to the orchestrator, or stop for the human.
- `reffy init` creates `.reffy/skills/spirit/spirit.md` from a template when it is missing and never overwrites it. The template has the sections Essence, Owns, Never does, Speaks with, and Human-only actions, and links to `.reffy/reffyspec/project.md` for the project's purpose.
- Add `reffy campaign list`, which shows each campaign in the manifest with its workspace, orchestrator, state, and the local project's role.
- `reffy doctor` warns when `spirit.md` is missing or still the unedited template.

## Impact
- Affected specs: `skills-directory`, `campaign-coordination`, `doctor-diagnostics`
- Affected code: `src/skills.ts`, `src/cli.ts`, `src/campaign.ts`, `src/doctor.ts`

## Supersedes
None

## Reffy References
- `campaign-watcher-and-spirit-design.md` - section 8 defines the skill, the project-written file, role lookup, and the doctor warning
