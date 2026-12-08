# Reffy Instructions

These instructions are for AI assistants working in this project.

## TL;DR Checklist

- Decide whether Reffy ideation is needed for this request.
- If needed, read existing context in `.reffy/artifacts/`.
- Add/update exploratory artifacts and keep them concise.
- Run `reffy reindex` and `reffy validate` after artifact changes.
- Use `reffy summarize --output json` and `reffy plan create` to turn artifact context into planning scaffolds.
- Before performing a Reffy workflow, complete the Skill Discovery Prerequisite below.

## Skill Discovery Prerequisite

Before running Reffy commands:

1. Inspect `.reffy/skills/` (or run `reffy skill list`) to enumerate available skills.
2. Match the request against each skill's `description`; optional triggers are supplementary.
3. Read the selected `SKILL.md` completely.
4. Follow that skill before running Reffy commands.

Use `reffy skill list --output json` for programmatic discovery. Resolve supporting file references relative to the selected skill directory.

For remote workspace, remote sync, shared-reference publication, or Paseo requests, read `.reffy/skills/sync-remote/SKILL.md` first. Loading these instructions does not authorize a remote push or other mutation; execute remote commands only when the request calls for them.

## When To Use Reffy

Use Reffy first when the request:
- Mentions early-stage ideation, exploration, brainstorming, or raw notes
- Needs context gathering before drafting a concrete implementation plan
- Refers to "reffy", "references", "explore", "context layer", or research artifacts
- Involves a remote workspace, remote synchronization, shared-reference publication, or Paseo

## When To Skip Reffy

You can skip Reffy when the request is:
- A narrow bug fix that does not need exploratory context
- A small refactor with no requirement/design ambiguity
- A formatting, typing, or tooling-only update with clear scope

## Reffy Workflow

1. Read existing artifacts in `.reffy/artifacts/`.
2. Add or update artifacts to capture exploratory context.
3. Run `reffy reindex` to index newly added files into `.reffy/manifest.json`.
4. Run `reffy validate` to verify manifest contract compliance.
5. Run `reffy plan create --change-id <id> --artifacts <files>` to generate proposal/tasks/spec scaffolds from the artifacts the change comes from when planning is ready.

## Relationship To ReffySpec

- Reffy owns ideation artifacts, manifest metadata, and native planning scaffolds.
- ReffySpec is the planning subsystem inside Reffy.
- The vendored fork at `/.vendor/ReffySpec` is reference-only for v1; first-party behavior lives in this repo.
- Reffy is the primary runtime authority for this project.
- ReffySpec files live under `.reffy/reffyspec/` as the canonical planning layout.
- Do not duplicate full proposal/spec content in Reffy artifacts; generate and link planning outputs from them.

## ReffySpec Citation Rules

When a ReffySpec proposal is informed by Reffy artifacts:
- After ideation approval, run `reffy summarize --output json` to shortlist candidate artifacts.
- Include a short "Reffy References" subsection in `proposal.md` (or design notes if more appropriate).
- Cite only artifact filenames that directly informed the proposal's problem, scope, decisions, or constraints.
- Cite artifact filenames and intent, for example:
  - `testing.md` - early constraints and tradeoffs for manifest validation
- Do not include generic process artifacts or unrelated notes just because they exist.
- Keep citations at proposal/design level; task-by-task traceability is optional unless the change is high risk.
- If no Reffy artifacts informed the change, explicitly state "No Reffy references used."

### Reusable Proposal Snippet

Use this in `.reffy/reffyspec/changes/<change-id>/proposal.md`:

```md
## Reffy References
- `artifact-name.md` - short note about how it informed this proposal
```

If none were used:

```md
## Reffy References
No Reffy references used.
```

## Campaigns

A campaign coordinates work across projects in a shared workspace. The orchestrator owns the definition at `.reffy/campaigns/<name>.json`; each participant records a pointer in its manifest's `campaigns` array.

- Orchestrator: `reffy campaign init <name> --goal "<goal>"`, edit the definition (participants, milestones), validate, then publish. `reffy campaign close <name>` ends it.
- Participant: `reffy campaign join <name> --orchestrator <project-id>` after the orchestrator has published the definition.
- Messages: write them with `reffy campaign message new <name> --to <project-id|all> --kind <ask|answer|ack|correction|notice> --slug <slug>`. The command assigns the number and frontmatter; do not number messages by hand, and never edit a published message. Send a correction instead.
- Linked changes: `reffy plan create --change-id <id> --artifacts <files> --campaign <name>` adds a `## Campaign` section to the proposal.
- Watching: `reffy campaign watch --once` reads the workspace change feed when the campaign's interval has passed and queues replies, contract changes, and other projects' activity in a local inbox. Exit code 3 means pending work. List it with `reffy campaign inbox`, read items with `reffy campaign inbox show <n|ref>`, and record handling with `reffy campaign inbox ack <n|ref> --action "<what was done>"`. Follow the `watcher` skill; never poll remote listings to look for news.
- Roles and boundaries: `reffy campaign list` shows this project's role in each campaign. Before a cross-project decision, follow the `spirit` skill, which reads the project-written `.reffy/skills/spirit/spirit.md`.
- Loading these instructions does not authorize publishing; push only when the request calls for it.

## Artifact Conventions

- Treat `.reffy/` as a repository-local guidance and ideation context layer.
- Keep artifact names clear and stable.
- Prefer markdown notes for exploratory content.
- Keep manifests machine-readable and schema-compliant (version 1).
