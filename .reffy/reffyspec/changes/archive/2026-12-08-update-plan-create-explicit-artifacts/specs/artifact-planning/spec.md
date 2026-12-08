## ADDED Requirements
### Requirement: Explicit Artifact Selection in Plan Create
When the manifest has indexed artifacts, `reffy plan create` SHALL require either `--artifacts <files>` or `--all`, and SHALL fail without writing anything when neither is given. The error SHALL name both options and list the indexed artifacts. When the manifest has no artifacts, neither option is required. The command output SHALL report how many artifacts were linked out of how many are indexed, and SHALL warn when `--all` links every artifact.

#### Scenario: No selection with indexed artifacts
- **WHEN** a user runs `reffy plan create --change-id add-feed` in a repository with indexed artifacts
- **THEN** the command exits non-zero without creating the change directory or changing the manifest
- **AND** the error names `--artifacts` and `--all` and lists the indexed artifacts

#### Scenario: Named artifacts
- **WHEN** a user runs `reffy plan create --change-id add-feed --artifacts idea.md`
- **THEN** only `idea.md` is linked to the change
- **AND** the output reports one linked artifact out of the indexed total

#### Scenario: All artifacts on request
- **WHEN** a user runs `reffy plan create --change-id add-feed --all`
- **THEN** every indexed artifact is linked
- **AND** the output warns that every artifact was linked

#### Scenario: Empty manifest
- **WHEN** a user runs `reffy plan create --change-id add-feed` in a repository with no indexed artifacts
- **THEN** the change is scaffolded without requiring `--artifacts` or `--all`
