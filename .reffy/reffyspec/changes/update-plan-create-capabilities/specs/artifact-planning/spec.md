## ADDED Requirements
### Requirement: Named Capabilities in Plan Scaffolds
`reffy plan create` SHALL accept a repeatable `--capability <name>` option, also accepting comma-separated values, and SHALL scaffold one `specs/<name>/spec.md` delta for each named capability, list every capability in the proposal's affected specs, and record every scaffolded file in the linked artifacts' `derived_outputs`. Names MUST be kebab-case. Without the option the command SHALL derive one capability from the change ID as before. The output SHALL label each capability as `existing` when a canonical spec exists for it and `new` otherwise.

#### Scenario: Scaffold several capabilities
- **WHEN** a user runs `reffy plan create --change-id add-feed --capability remote-sync --capability campaign-coordination`
- **THEN** the change contains `specs/remote-sync/spec.md` and `specs/campaign-coordination/spec.md`
- **AND** the proposal lists both capabilities as affected specs
- **AND** both spec files are recorded in the linked artifacts' `derived_outputs`

#### Scenario: Label existing and new capabilities
- **WHEN** one named capability has a canonical spec and another does not
- **THEN** the command output labels the first `existing` and the second `new`

#### Scenario: Reject an invalid capability name
- **WHEN** a user passes `--capability Remote_Sync`
- **THEN** the command exits non-zero without creating the change directory

#### Scenario: Default derived capability
- **WHEN** a user runs `reffy plan create --change-id add-feed` without `--capability`
- **THEN** the change contains `specs/feed/spec.md` as before

### Requirement: Planning Output Reconciliation on Reindex
`reffy reindex` SHALL reconcile the recorded planning outputs of active changes. For each artifact linked to a change whose directory exists under `.reffy/reffyspec/changes/<id>/`, linked by `related_changes` or by a recorded output under that directory, reindex SHALL drop recorded outputs under the directory that are not files and SHALL record the change's existing `proposal.md`, `tasks.md`, `design.md`, and `specs/*/spec.md` files that are not recorded. Reindex MUST NOT change outputs of archived changes, of changes whose directory is absent, or outside the change directory.

#### Scenario: Rename a scaffolded delta
- **WHEN** a user renames `specs/feed/` to `specs/remote-sync/` in an active change and runs `reffy reindex`
- **THEN** the linked artifacts record `specs/remote-sync/spec.md` and no longer record `specs/feed/spec.md`
- **AND** `reffy validate` passes

#### Scenario: Add a delta by hand
- **WHEN** a user adds `specs/manifest-identity/spec.md` to an active change and runs `reffy reindex`
- **THEN** the linked artifacts record the new spec file

#### Scenario: Change directory is absent
- **WHEN** an artifact records outputs of a change whose directory does not exist
- **THEN** reindex leaves those outputs unchanged
- **AND** `reffy validate` still reports them as missing
