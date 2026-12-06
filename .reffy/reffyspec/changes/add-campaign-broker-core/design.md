## Context
Campaign coordination today rests on conventions written in the orchestrator's workplan: file prefixes, a message naming pattern with a hand-kept counter, and a status page template. `campaign-primitive-design-questions.md` surveyed the reconstitution campaign and found the conventions break where people keep state by hand. This change implements the broker core (step 3a). It follows that artifact's principle: derive whatever an existing document already records, and declare only what nothing else knows.

### Problem Summary
- Message numbers collide, so message references are ambiguous.
- Asks and acknowledgments are prose, so open asks and acknowledged contract revisions cannot be computed.
- A campaign has no definition a tool can read, and a change joins a campaign only by its prefix.

## Goals / Non-Goals
- Goals:
  - A campaign definition owned by a fixed orchestrator, readable by every member from the workspace.
  - Message files whose numbers cannot collide and whose kind and references a tool can read.
  - An explicit, optional link from a change to its campaign.
  - Offline validation of all of the above.
- Non-Goals:
  - The computed status view, status page frontmatter, and the decision heading format. These wait for step 3b, after 3a has been used in a campaign.
  - Watching, inboxes, and wake-ups (step 4).
  - Converting the reconstitution campaign. It stays as it is.

## Decisions

### Definition
- Decision: The definition is `.reffy/campaigns/<name>.json` in the orchestrator's tree, published with the rest of `.reffy/`. Its fields are:
  - `version` (1), `name` (kebab-case), `workspace_id`, `orchestrator` (a project ID), and `state` (`active` or `closed`), plus `created_at` and an optional `closed_at`.
  - `goal` (a sentence) and `workplan`, an optional `.reffy/`-relative path to the prose workplan in the orchestrator's tree. Assignments and deliverables stay in the workplan.
  - `participants`: entries with `project_id`, `role`, and an optional `depends_on` list of project IDs. The orchestrator may appear here with its own role.
  - `milestones`: entries with `id`, `title`, and `exit_criterion`.
  - `prefixes`: `artifacts` and an optional `changes`. The artifact prefix is always `<name>-`. The change prefix is a naming convention only.
  - `poll_interval_minutes`: an integer, default 10, for the step 4 watcher.
  - Rationale: These are the fields the workplan held as prose that tools need. Fixing the artifact prefix to `<name>-` lets message files be recognized offline from the manifest's `campaigns` entry alone.
- Decision: The orchestrator is fixed at creation.
  - `init` refuses to overwrite an existing definition. `reffy validate` fails when a local definition's `orchestrator` is not the manifest's `project_id`. `join` fails when the published definition's orchestrator differs from the one named on the command line.
  - Rationale: This was decided for campaigns in `campaign-coordination-skills.md`, and it is what lets a member's pointer stay valid for the life of the campaign.
- Decision: `init` writes the skeleton, and the orchestrator edits the rest directly.
  - `init` takes `--workspace-id`, `--goal`, and an optional `--workplan`, and writes empty `participants` and `milestones`. The orchestrator adds participants and milestones by editing the JSON, which is its own document, and `reffy validate` checks the result. A command for each field would add surface without adding safety.

### Membership
- Decision: The manifest gains an optional `campaigns` array whose entries are `{ name, workspace_id, orchestrator }`. Names are unique, and `workspace_id` must be one of the manifest's `workspace_ids`.
  - The orchestrator's `init` writes its own entry. A participant's `join` writes one after verifying the published definition.
  - Rationale: The pointer lives in the manifest so it cannot share a path with the orchestrator's definition, and so offline commands know which campaigns the project belongs to.
- Decision: `join` is the only campaign command that reads the remote.
  - It reads `.reffy/campaigns/<name>.json` from the orchestrator's project in the campaign's workspace, using the existing remote linkage and `--workspace-id` selection. It checks the orchestrator and that the local project is listed as a participant, then writes the manifest entry. It writes nothing remote.
  - `init`, `message new`, `close`, and validation work offline.

### Messages
- Decision: A campaign message is an artifact named `<name>-msg-<from>-to-<to>-<NNN>-<slug>.md`, where `<from>` is the local project, `<to>` is a project ID or `all`, and `<NNN>` is the sender's number, three or more digits. This is the reconstitution naming with the prefix fixed to the campaign name.
- Decision: `message new` assigns the next number.
  - It scans the local `.reffy/artifacts/` for this campaign's messages from the local project and uses one more than the highest number. The local tree includes messages written but not yet pushed, which the remote cannot see, and the scan needs no network request.
  - It writes the frontmatter, a title line, and an empty body for the author to fill, then reindexes so the manifest stays valid.
- Decision: Message frontmatter holds `kind` and the references that kind needs. The sender, recipient, and number come only from the file name.
  - `ask`: no required reference.
  - `answer`: `replies_to`, naming the ask it settles.
  - `ack`: `contract`, with `project`, `path` (a `.reffy/`-relative path), and `digest` (`sha256:<64 lowercase hex>`), the form Reffy used in message 004 to paseo-core.
  - `correction`: `corrects`, naming the message it replaces.
  - `notice`: an optional `withdraws`, naming one of the sender's own asks that it withdraws.
  - Any kind may also carry `replies_to` to show threading without closing an ask. Only an `answer` closes one.
- Decision: A message reference is `<from>/<NNN>`, for example `paseo-core/025`. Tool-assigned numbers make this unique within a campaign.
- Decision: Validation checks only messages of campaigns in the manifest, recognized by the `<name>-msg-` prefix. It checks the file name pattern, that `<from>` is the local project, that the frontmatter is valid YAML with a known `kind` and the fields it requires, and that references are well-formed. It does not resolve references against other projects' messages, which would need the network.
  - Rationale: Earlier campaigns and their messages keep validating as plain artifacts.

### Closing
- Decision: `close` is run by the orchestrator. It sets `state` to `closed` and records `closed_at`. Messages, decisions, and status pages stay in place as the campaign's record, as decided in `campaign-coordination-skills.md`.
- Decision: `message new` refuses a campaign whose local definition is closed. A participant cannot tell offline that a campaign closed, so it is the step 4 watcher that will surface a closed campaign.

### Linked changes
- Decision: `proposal.md` may contain a `## Campaign` section holding one campaign name on its own line.
  - `reffy plan create --campaign <name>` writes it and requires that the name is in the manifest's `campaigns`.
  - `reffy plan validate` fails when the section is present but holds anything other than one kebab-case name, or a name that is not in the manifest's `campaigns`. Reffy does not validate `## Supersedes` today, so this is new validation behavior.
  - Rationale: The link lives in the change itself, so the step 3b view can compute each member's current changes without a declared status field. Prefixes stay conventions only.

## Risks / Trade-offs
- The formats come from one campaign. Keeping 3a to the broker core, and waiting to build the status view until 3a has been used, limits how much of that one campaign is built into the formats.
- `join` can only check membership at the time it runs. A participant removed later still holds its pointer until the step 4 watcher reads the definition again.

## Reffy Inputs
- campaign-primitive-design-questions.md
- campaign-coordination-skills.md

## Open Questions
- Should `reffy campaign init` also create a workplan stub at the path it records, or only link to one the orchestrator writes?
