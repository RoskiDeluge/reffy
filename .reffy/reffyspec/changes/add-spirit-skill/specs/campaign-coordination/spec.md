## ADDED Requirements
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
