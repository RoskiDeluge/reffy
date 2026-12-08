# artifact-planning Specification

## Purpose
TBD - created by archiving change refactor-reffyspec-planning-subsystem. Update Purpose after archive.

## Requirements

### Requirement: Artifact-Driven Planning Generation
The system SHALL provide a planning workflow that generates OpenSpec-style planning scaffolds from indexed Reffy artifacts.

#### Scenario: Generate planning scaffolds from artifacts
- **WHEN** a user invokes the planning generation workflow against indexed artifacts
- **THEN** the system produces planning scaffolds derived from the selected artifact context
- **AND** the generated outputs are suitable for use within the repository's OpenSpec change workflow

### Requirement: Minimum V1 Planning Outputs
The planning subsystem SHALL generate, at minimum, a proposal scaffold, a tasks scaffold, and spec delta scaffolds, plus any required boilerplate needed for managed instructions or manifest-linked planning references.

#### Scenario: V1 planning output set
- **WHEN** the user generates a planning scaffold for a proposed change
- **THEN** the output includes `proposal.md`, `tasks.md`, and one or more spec delta files
- **AND** any required boilerplate needed by the workflow is generated consistently

### Requirement: Artifact Traceability In Generated Plans
Generated planning outputs MUST preserve traceability back to the Reffy artifacts that informed them.

#### Scenario: Generated proposal cites source artifacts
- **WHEN** the system creates planning outputs from indexed artifacts
- **THEN** the generated proposal or equivalent design note includes explicit references to the source artifacts used
- **AND** the traceability format is stable enough for review and automation

### Requirement: Harness-Agnostic Planning UX
The planning subsystem SHALL expose its primary capabilities through stable CLI commands rather than harness-specific slash commands.

#### Scenario: Planning commands are discoverable from CLI help
- **WHEN** a user inspects the CLI help or planning command help
- **THEN** the available planning workflow is expressed as standard command verbs and flags
- **AND** the workflow does not require a harness-specific slash command abstraction

### Requirement: Prototype-Safe Artifact Section Parsing
The planning subsystem SHALL parse indexed Markdown artifacts without failing when a normalized heading matches an inherited `Object.prototype` property name.

#### Scenario: Indexed artifact heading normalizes to constructor
- **WHEN** `reffy plan create` processes indexed artifacts and one artifact contains a heading whose normalized form is `constructor`
- **THEN** the planning workflow completes without throwing a type error while collecting artifact sections
- **AND** the generated planning outputs remain available for the selected change id
- **AND** the user does not need to exclude the artifact with `--artifacts` to avoid the crash

#### Scenario: Indexed artifact heading normalizes to another inherited key
- **WHEN** `reffy plan create` processes indexed artifacts and one artifact contains a heading whose normalized form matches another inherited object key such as `toString` or `hasOwnProperty`
- **THEN** section parsing treats that heading as ordinary artifact input
- **AND** planning generation remains available for the full indexed workspace

### Requirement: Derived Planning Output Integrity
The system MUST treat repository-relative artifact `derived_outputs` values as integrity links to local planning files.

#### Scenario: Derived output target exists
- **WHEN** `reffy validate` inspects a repository-relative `derived_outputs` entry whose target is an existing file
- **THEN** the link passes derived-output integrity validation

#### Scenario: Derived output target is missing or not a file
- **WHEN** `reffy validate` inspects a repository-relative `derived_outputs` entry whose target is absent or is not a file
- **THEN** validation exits non-zero
- **AND** the error identifies the artifact and invalid output path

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
