## ADDED Requirements
### Requirement: Campaign Membership in the Manifest
The manifest contract SHALL support an optional top-level `campaigns` array whose entries hold `name`, `workspace_id`, and `orchestrator`. Validation MUST require kebab-case values, unique names, and a `workspace_id` that is one of the manifest's `workspace_ids`, and MUST preserve the array through reindexing and manifest rewrites.

#### Scenario: Manifest without campaigns
- **WHEN** a manifest has no `campaigns` field
- **THEN** validation does not fail because of it

#### Scenario: Campaign in an unknown workspace
- **WHEN** a `campaigns` entry names a `workspace_id` that is not in `workspace_ids`
- **THEN** validation fails and names the entry and the workspace id

#### Scenario: Reindex keeps memberships
- **WHEN** `reffy reindex` rewrites a manifest that has `campaigns`
- **THEN** every entry is preserved unchanged
