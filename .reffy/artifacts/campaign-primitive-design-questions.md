# Step 3 design questions: what the reconstitution campaign shows

Step 3 of `campaign-coordination-skills.md` makes the campaign a Reffy primitive: a definition owned by the orchestrator, ordinary documents filed under it, linked changes, and a computed `reffy campaign status` view. Before proposing it, I surveyed the reconstitution campaign in `nuveris-v1` (read-only, 2026-12-06). This artifact records what the survey found and recommends an answer to each of the four open design questions. The recommendations were revised after a second review on 2026-12-06. The reconstitution campaign itself stays as it is. New campaigns would adopt the primitive after the current milestones.

## What the campaign looks like

- **Participants.** Six of the workspace's eleven projects take part: `nuveris` (orchestrator and governance), `paseo-core`, `rastro`, `auto-bench`, `in-vitro-patching`, and `reffy`. The workplan excludes `popper`, `pppr`, `faro`, and `durable-forms`, and puts `context-workbench` out of scope.
- **Definition.** The workplan already holds everything a campaign definition needs, as prose: goal and acceptance test, roles and assignments, dependencies per project, milestones M0–M4 with exit criteria, file prefixes (`reconstitution-` artifacts, `reconstitute-` changes), the status template, and the publishing rules.
- **Messages.** 131 messages: `nuveris` 37, `auto-bench` 28, `paseo-core` 25, `rastro` 19, `in-vitro-patching` 18, `reffy` 4. Twenty-one are addressed to `all`. Every file name follows `reconstitution-msg-<from>-to-<to>-<NNN>-<slug>.md`.
- **Decisions.** `reconstitution-decisions.md` holds D-001 to D-020 as `## D-NNN Title (date, note)` headings with prose bodies. Revisions are marked in the heading (D-005 "revised"), and one decision is labeled "a recommendation" (D-019).
- **Changes.** Every campaign change starts with `reconstitute-`. Each proposal refers to the workplan and decisions in prose. No proposal names the campaign in a fixed place.

## Friction the survey found

- **Message numbers collide.** The sender's counter is kept by hand. `auto-bench` used 015, 016, and 021 twice each, and `nuveris` used 016 twice, each time for different recipients. `in-vitro-patching` skipped 012 and 013, and `nuveris` skipped 007. File names stay unique, but a reference such as "message 016" is ambiguous.
- **Status pages drift from the template.**
  - `Updated:` appears as a plain date with a note, as `…T23:45Z`, and as `…T22:25:13Z`.
  - `paseo-core` lists three changes on one `Current change:` line, and `auto-bench` renamed the label to `Current changes:`.
  - `auto-bench` added a `Process note:` field.
  - "Done since last update" grows into a full history. `nuveris` has 25 entries.
- **Status pages go stale.** `nuveris`'s `Next:` still says to wait for paseo-core's answer on D-014, while its own done list records D-014 as settled and amended. Its asks still list messages 006 and 008. Later messages may have answered them, but the survey did not read those threads to confirm it.
- **Asks are free text.** The template says each ask is "also sent as a message", but nothing links an ask to its message or to the reply that closes it.
- **Acknowledgments carry the contracts, without structure.** Eighteen of the 131 message slugs are acknowledgments, acceptances, or confirmations, and milestone M1 was defined by them. None records which revision of a contract it acknowledges in a form a tool can read.
- **Change membership depends on the prefix.** paseo-core's `reconstitute-workspace-change-feed` uses the campaign prefix even though it is coordination support for after M3. The prefix cannot tell campaign work apart from work that only came out of the campaign.
- **Related findings for later fixes.**
  - D-001 forbids `--prune`, so archived changes leave stale paths on the remote (auto-bench's process note). Reffy 1.12.2 and step 1 now prune verified archive moves safely, so after M3 the rule could allow `--prune` without `--force`.
  - `reffy plan create` records the spec delta's path in `derived_outputs`, so renaming the delta breaks the manifest until it is fixed by hand. This happened again while planning steps 1 and 2.
  - The process notes ask for a structured decision record with an ID, a status, what it waits on, and what replaces it.

## Recommendations

One principle runs through all four: the view derives whatever it can from documents that already record the fact, and participants declare only what nothing else knows. A derived field cannot go stale, and smaller formats are less likely to overfit to the one campaign surveyed.

### 1. Discovery: participants record a pointer to the orchestrator
The orchestrator owns `.reffy/campaigns/<name>.json` in its own tree and publishes it. A participant runs something like `reffy campaign join <name> --orchestrator <project>`, which records a pointer (campaign name, workspace ID, orchestrator project) as a `campaigns` entry in the participant's manifest, next to `workspace_ids`. Every campaign command then reads the authoritative definition from the orchestrator's projection. The workplan already tells every participant who the orchestrator is, and fixing the orchestrator at creation means the pointer never changes.

- The pointer lives in the manifest, not at `.reffy/campaigns/<name>.json` in the participant's tree. That path belongs to the orchestrator's definition, and a participant file there would be published with the same path and a different meaning.
- `join` checks that the orchestrator's definition exists and lists this project as a participant.
- The definition links to the prose workplan. The JSON holds roles, dependencies, and milestones, but assignments and deliverables stay in the workplan document.
- Rejected: scanning every project for definitions on each run. It repeats the polling cost step 2 removes.
- Later: once the change feed is live, `reffy campaign list` can find definitions workspace-wide with one `--prefix .reffy/campaigns/` read.

### 2. Status: a small frontmatter for what only the participant knows
Put three fields in YAML frontmatter: `updated` (ISO 8601 UTC), `adoption`, and `blocked_on` (references to messages or decisions by ID). The Markdown body stays free-form for history, next steps, and notes. Reffy already parses YAML frontmatter for skills, so this needs no new dependency.

The view computes everything else, because each of these is already recorded somewhere more reliable:
- **Current changes and their phase** come from the changes that name the campaign (recommendation 3), their task progress, and whether they are archived.
- **Asks** come from messages (recommendation 4).
- **Role** comes from the orchestrator's definition.
- **Contracts consumed** come from acknowledgment messages (recommendation 4).

The survey found that a template does not hold the shape and that declared fields go stale. Frontmatter fixes the first problem only, so the fields it holds are kept to those that cannot be derived.

- For existing pages without frontmatter, the view shows the page's path and its `Updated:` line, and marks the page as unstructured rather than guessing at its bullets.

### 3. Change linking: an optional `## Campaign` section in `proposal.md`
A change names its campaign in a `## Campaign` section containing one campaign name, in the same pattern as the existing optional `## Supersedes` section. `reffy plan create --campaign <name>` writes the section. The section is optional because most changes belong to no campaign. Prefixes remain a naming convention only. This lets the view show each participant's current change from the changes themselves, and settles the case of a change that uses the prefix without serving the campaign.

- `reffy plan validate` would check that the section holds one kebab-case name that matches a campaign in the manifest. This is new behavior: Reffy does not validate `## Supersedes` today.

### 4. Asks, answers, and acknowledgments are messages
Give messages a small frontmatter with a `kind` and the references that kind needs. The sender, recipient, and sequence number stay in the file name, which remains their single source.

- **`ask`** opens a request. It stays open until a message of kind `answer` names it in `replies_to`, or the asker sends a message that withdraws it. An ordinary reply does not close it, because a reply can be partial or "not yet". An ask addressed to `all` is closed the same way, by an explicit answer or a withdrawal.
- **`answer`** names the ask it settles in `replies_to`.
- **`ack`** acknowledges a contract revision. It carries the contract's project, path, and content digest, in the form Reffy used in message 004 to paseo-core. This is what lets the view show which revision of each contract each consumer has acknowledged.
- **`correction`** names the message it corrects in `corrects`.
- **`notice`** covers everything else.

A status page's `blocked_on` refers to messages and decisions by ID. The view computes open asks, their age, and contract acknowledgments from messages, which never change, so a stale status page cannot hide an answered ask.

- **Message numbers come from the tool.** A command such as `reffy campaign message new --to <project> --kind ask --slug <slug>` assigns the sender's next number from the campaign messages in the sender's local tree, writes the frontmatter, and fills in the file name. The local tree is the right source because it includes messages written but not yet pushed, which the remote cannot see, and it needs no network request.
- **Decisions.** Keep the decision log as one document. Fix its heading format at `## D-NNN Title` and add an optional status line (`binding`, `recommendation`, or `replaced by D-NNN`, with an optional revision date). The view then lists decisions without parsing their prose, which also covers the structured decision record the process notes ask for.

## Proposed shape of step 3

Split the step in two. Reffy's role for now is to be a very good message broker and planner, and the formats below come from one campaign, so the status view should wait until they have been used.

### 3a: the broker core
- `.reffy/campaigns/<name>.json`, owned by the orchestrator, with the orchestrator fixed at creation. It holds the goal, a link to the workplan, participants and roles, dependencies, milestones with exit criteria, prefixes, the polling interval, and the state (`active` or `closed`).
- A `campaigns` entry in each participant's manifest, written by `join`.
- Message frontmatter with the five kinds, and tool-assigned message numbers.
- The optional `## Campaign` section in `proposal.md`, with `reffy plan create --campaign`.
- Commands: `reffy campaign init` (orchestrator), `join` (participant), `message new`, and `close`.
- Checks in `reffy validate` and `reffy plan validate` for the definition, the manifest entry, message frontmatter, and the campaign section.

### 3b: the status view, after 3a has been used in a campaign
- Status frontmatter (`updated`, `adoption`, `blocked_on`) and the `## D-NNN` decision heading format.
- `reffy campaign status`, computed from the definition, linked changes, messages, status frontmatter, and decision headings.
- Test fixtures built from copies of the reconstitution workplan, status pages, and a sample of messages, converted to the new formats. The view must be able to describe that campaign as it actually ran.

The `/watcher` and its inbox stay in step 4, built on the change feed and on these message IDs.

## Sources

- `nuveris-v1 / nuveris`: `reconstitution-workplan.md`, `reconstitution-decisions.md`, `reconstitution-process-notes.md`, `reconstitution-status-nuveris.md`
- Status pages for `paseo-core`, `rastro`, `auto-bench`, `in-vitro-patching`, and `reffy`
- All 131 `reconstitution-msg-` file names across the six participants, and the `proposal.md` of six `reconstitute-` changes
- [Campaign coordination design](campaign-coordination-skills.md)
