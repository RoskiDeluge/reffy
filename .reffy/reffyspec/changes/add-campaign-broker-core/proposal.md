# Change: Add campaign definitions and messages as a Reffy primitive

## Why
The reconstitution campaign coordinated six projects through Reffy using only naming conventions, and the survey of its 131 messages found where conventions alone break down. Senders keep message numbers by hand, and they collided four times, so "message 016" is ambiguous. Asks and contract acknowledgments are free text, so nothing records which ask is still open or which revision of a contract a consumer acknowledged, even though milestone M1 was defined by those acknowledgments. Changes join the campaign only through a name prefix, which also catches work that merely came out of the campaign.

This is step 3a of the sequence in `campaign-coordination-skills.md`: the broker core. It makes the campaign a defined object and gives messages a machine-readable form, so that the step 3b status view and the step 4 watcher can be built on facts rather than prose.

## What Changes
- **Campaign definition.** The orchestrator owns `.reffy/campaigns/<name>.json`: the goal, a link to the prose workplan, participants with roles and dependencies, milestones with exit criteria, prefixes, the polling interval, and the state. The orchestrator is fixed when the campaign is created.
- **Membership in the manifest.** A `campaigns` entry in each member's manifest records the campaign name, its workspace, and its orchestrator.
- **Commands.**
  - `reffy campaign init` creates a definition for the local project as orchestrator.
  - `reffy campaign join` reads the orchestrator's published definition, checks that it lists the local project, and records the membership.
  - `reffy campaign message new` writes a message file with a tool-assigned number and frontmatter.
  - `reffy campaign close` marks the local campaign closed.
- **Messages.** Message files gain YAML frontmatter with one of five kinds (`ask`, `answer`, `ack`, `correction`, `notice`) and the references each kind needs. The sender, recipient, and number stay in the file name.
- **Linked changes.** An optional `## Campaign` section in `proposal.md` names the campaign a change serves. `reffy plan create --campaign <name>` writes it.
- **Validation.** `reffy validate` checks the definition, the manifest entry, and campaign message frontmatter. `reffy plan validate` checks the `## Campaign` section.

## Impact
- Affected specs: `campaign-coordination` (new), `manifest-identity`, `planning-validation`, `artifact-planning`
- Affected code: a new `src/campaign.ts`; `src/cli.ts` (the `campaign` command group and `plan create --campaign`); `src/manifest.ts` and `src/types.ts` (the `campaigns` entry); `src/storage.ts` or validation wiring for definitions and messages; `src/plan.ts` and `src/plan-runtime.ts` (the `## Campaign` section); tests; `CHANGELOG.md`
- Compatibility: every addition is optional. Manifests, changes, and artifacts without campaign data validate as before. Messages from campaigns that predate this change, such as the reconstitution campaign, are not checked, because they don't follow the new file naming.
- Not included: the status view and status page frontmatter (step 3b), the `## D-NNN` decision format (step 3b), and the watcher, inbox, `/spirit`, and `/watcher` skills (step 4).

## Supersedes
None

## Reffy References
- `campaign-primitive-design-questions.md` - survey findings and the revised recommendations this change implements as step 3a
- `campaign-coordination-skills.md` - the campaign model and the four-step sequence
