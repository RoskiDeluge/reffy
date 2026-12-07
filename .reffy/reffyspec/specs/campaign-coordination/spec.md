# campaign-coordination Specification

## Purpose
TBD - created by archiving change add-campaign-broker-core. Update Purpose after archive.

## Requirements

### Requirement: Campaign Definition
A campaign SHALL be defined by `.reffy/campaigns/<name>.json` in the orchestrator's tree, holding `version`, `name`, `workspace_id`, `orchestrator`, `state` (`active` or `closed`), `created_at`, optional `closed_at`, `goal`, optional `workplan`, `participants` (each with `project_id`, `role`, and optional `depends_on`), `milestones` (each with `id`, `title`, and `exit_criterion`), `prefixes` (`artifacts`, always `<name>-`, and optional `changes`), and `poll_interval_minutes`. The orchestrator SHALL NOT change after creation.

#### Scenario: A valid definition
- **WHEN** `reffy validate` runs in the orchestrator's repository with `.reffy/campaigns/launch.json` whose `orchestrator` is the manifest's `project_id`
- **AND** every participant ID, milestone ID, and prefix is well-formed
- **THEN** validation passes

#### Scenario: The definition names another orchestrator
- **WHEN** a local definition's `orchestrator` differs from the manifest's `project_id`
- **THEN** `reffy validate` fails and names the definition and both project IDs

#### Scenario: Malformed definition fields
- **WHEN** a definition has an unknown `state`, a duplicate participant, a `depends_on` entry that is not a participant, an artifact prefix other than `<name>-`, or a `workspace_id` that is not in the manifest's `workspace_ids`
- **THEN** `reffy validate` fails and reports each invalid field

### Requirement: Campaign Initialization
`reffy campaign init <name>` SHALL create a definition with the local project as orchestrator and record the campaign in the manifest, and SHALL refuse to overwrite an existing definition.

#### Scenario: Orchestrator creates a campaign
- **WHEN** a user runs `reffy campaign init launch --workspace-id ws-a --goal "Ship the launch"`
- **THEN** Reffy writes `.reffy/campaigns/launch.json` with `orchestrator` set to the manifest's `project_id`, `state` `active`, and the artifact prefix `launch-`
- **AND** adds `{ name: "launch", workspace_id: "ws-a", orchestrator: <project_id> }` to the manifest's `campaigns`
- **AND** makes no network request

#### Scenario: The campaign already exists
- **WHEN** `.reffy/campaigns/launch.json` already exists
- **THEN** `reffy campaign init launch` fails without changing any file

### Requirement: Joining a Campaign
`reffy campaign join <name> --orchestrator <project>` SHALL read the orchestrator's published definition from the selected workspace, SHALL confirm the orchestrator and that the local project is a participant, and only then SHALL record the campaign in the manifest. It SHALL NOT write remote state.

#### Scenario: A listed participant joins
- **WHEN** the definition published by `nuveris` lists the local project as a participant
- **AND** a user runs `reffy campaign join launch --orchestrator nuveris --workspace-id ws-a`
- **THEN** Reffy adds `{ name: "launch", workspace_id: "ws-a", orchestrator: "nuveris" }` to the manifest's `campaigns`

#### Scenario: The project is not a participant
- **WHEN** the published definition does not list the local project
- **THEN** the command fails, names the orchestrator to ask, and leaves the manifest unchanged

#### Scenario: The orchestrator does not match
- **WHEN** the published definition's `orchestrator` differs from `--orchestrator`
- **THEN** the command fails and leaves the manifest unchanged

#### Scenario: No definition is published
- **WHEN** the orchestrator's project has no `.reffy/campaigns/launch.json` in the workspace
- **THEN** the command fails and says the orchestrator must create and publish the campaign first

### Requirement: Campaign Messages
A campaign message SHALL be an artifact named `<name>-msg-<from>-to-<to>-<NNN>-<slug>.md`, where `<from>` is the sending project, `<to>` is a project ID or `all`, and `<NNN>` is the sender's number of at least three digits. Its YAML frontmatter SHALL hold a `kind` of `ask`, `answer`, `ack`, `correction`, or `notice`, with `answer` requiring `replies_to`, `ack` requiring `contract` (`project`, `path`, and a `sha256:<64 lowercase hex>` `digest`), and `correction` requiring `corrects`. A `notice` MAY carry `withdraws`, and any kind MAY carry `replies_to`. Message references SHALL have the form `<from>/<NNN>`.

#### Scenario: A valid acknowledgment
- **WHEN** `launch-msg-reffy-to-paseo-core-004-feed-ack.md` has `kind: ack` and a `contract` with project, path, and digest
- **THEN** `reffy validate` passes

#### Scenario: A kind is missing its reference
- **WHEN** a message has `kind: answer` without `replies_to`
- **THEN** `reffy validate` fails and names the message and the missing field

#### Scenario: A message claims another sender
- **WHEN** a message file in the local tree names a `<from>` other than the manifest's `project_id`
- **THEN** `reffy validate` fails, because a project publishes only its own messages

#### Scenario: Messages of earlier campaigns are untouched
- **WHEN** the local tree holds messages whose prefix matches no campaign in the manifest
- **THEN** `reffy validate` treats them as ordinary artifacts

### Requirement: Message Numbering
`reffy campaign message new` SHALL assign the sender's next message number from the campaign's messages in the local tree, SHALL write the file name, frontmatter, and a title line, and SHALL reindex the manifest. It SHALL make no network request.

#### Scenario: Next number from the local tree
- **WHEN** the local tree holds `launch-msg-reffy-to-nuveris-001-kickoff.md` and `launch-msg-reffy-to-all-003-notes.md`
- **AND** a user runs `reffy campaign message new launch --to paseo-core --kind ask --slug feed-contract`
- **THEN** Reffy writes `launch-msg-reffy-to-paseo-core-004-feed-contract.md` with `kind: ask`

#### Scenario: Required references are given as options
- **WHEN** a user runs `reffy campaign message new launch --to paseo-core --kind answer --slug ok` without `--replies-to`
- **THEN** the command fails before writing a file and names the missing option

#### Scenario: The campaign is closed or unknown
- **WHEN** the campaign is not in the manifest's `campaigns`, or its local definition has `state: closed`
- **THEN** the command fails without writing a file

### Requirement: Closing a Campaign
`reffy campaign close <name>` SHALL be run by the orchestrator, SHALL set the definition's `state` to `closed` and record `closed_at`, and SHALL leave messages and other campaign documents in place.

#### Scenario: Orchestrator closes the campaign
- **WHEN** the orchestrator runs `reffy campaign close launch`
- **THEN** `.reffy/campaigns/launch.json` has `state: closed` and a `closed_at` timestamp
- **AND** no message or other artifact is removed

#### Scenario: A participant tries to close the campaign
- **WHEN** a project that has no local definition for the campaign runs `reffy campaign close launch`
- **THEN** the command fails and says only the orchestrator can close the campaign

### Requirement: Listing Campaign Memberships
`reffy campaign list` SHALL list every campaign in the manifest's `campaigns` with its name, workspace, orchestrator, state, and the local project's role, in text and JSON output. For a campaign the local project orchestrates, the command SHALL read the local definition and make no network request. For other campaigns it SHALL read the orchestrator's published definition. When a definition cannot be read, the command SHALL still list the campaign with its role and state reported as unknown, print a warning, and exit zero.

#### Scenario: List as orchestrator
- **WHEN** the orchestrator runs `reffy campaign list`
- **THEN** the campaign is listed with role `orchestrator` and its state
- **AND** no network request is made

#### Scenario: List as participant
- **WHEN** a participant runs `reffy campaign list`
- **THEN** the campaign is listed with the role the published definition gives the local project

#### Scenario: Definition cannot be read
- **WHEN** the orchestrator's definition cannot be fetched
- **THEN** the campaign is listed with role and state `unknown` and a warning
- **AND** the command exits zero

#### Scenario: No campaigns
- **WHEN** the manifest has no `campaigns`
- **THEN** the command reports that the project is in no campaigns and exits zero
