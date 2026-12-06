## ADDED Requirements
### Requirement: Campaign-Linked Change Scaffolds
`reffy plan create` SHALL accept `--campaign <name>` and, when given, SHALL write a `## Campaign` section containing that name into the scaffolded `proposal.md`. The name MUST be a campaign in the manifest's `campaigns`.

#### Scenario: Scaffold a campaign change
- **WHEN** a user runs `reffy plan create --change-id add-feed --campaign launch`
- **AND** the manifest's `campaigns` includes `launch`
- **THEN** the scaffolded `proposal.md` contains a `## Campaign` section with `launch`
- **AND** the change passes `reffy plan validate`

#### Scenario: Unknown campaign
- **WHEN** `--campaign` names a campaign that is not in the manifest
- **THEN** the command fails before creating the change directory

#### Scenario: No campaign
- **WHEN** a user runs `reffy plan create` without `--campaign`
- **THEN** the scaffolded `proposal.md` has no `## Campaign` section
