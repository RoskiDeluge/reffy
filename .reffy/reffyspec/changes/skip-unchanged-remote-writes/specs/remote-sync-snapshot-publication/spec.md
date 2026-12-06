## MODIFIED Requirements
### Requirement: Snapshot Publication Semantics
`reffy remote push` SHALL scan the full local `.reffy/` tree, SHALL send only the documents the push plan classifies as added or updated, SHALL keep remote documents that are missing locally unless the user explicitly requests pruning, and SHALL report what changed by path.

#### Scenario: Push reports import results
- **WHEN** a user runs `reffy remote push` with valid manifest identity and remote linkage for a selected workspace id
- **THEN** the CLI scans the full local `.reffy/` tree and computes the push plan
- **AND** the CLI sends the added and updated documents to the selected Paseo workspace import target
- **AND** the payload distinguishes the local source identity from the selected workspace projection identity
- **AND** the command reports import counts such as created, updated, deleted, and imported when available, together with the number of unchanged documents that were not sent
- **AND** the output states whether the push ran in keep-missing or prune mode

#### Scenario: Unchanged documents are not sent
- **WHEN** the local `.reffy/` tree holds 196 documents
- **AND** the push plan classifies 2 as added, 1 as updated, and 193 as unchanged
- **THEN** the import payload contains exactly the 3 added and updated documents
- **AND** the output reports 2 created, 1 updated, and 193 unchanged

#### Scenario: Nothing needs publishing
- **WHEN** the push plan has no added or updated documents
- **AND** the push either keeps remote-only documents or has no remote-only documents to prune
- **THEN** the CLI does not register the project, import documents, or delete documents
- **AND** the output states that the remote project already matches the local tree
- **AND** the CLI does not update `last_imported_at` in local linkage state

#### Scenario: Default push keeps remote-only documents
- **WHEN** a user runs `reffy remote push` without `--prune`
- **AND** the remote project holds documents whose paths are not in the local `.reffy/` tree
- **THEN** the CLI imports with `replace_missing` disabled
- **AND** those remote documents remain on the remote
- **AND** the output lists each kept remote-only path and explains that `--prune` would delete them

#### Scenario: Pruning push deletes remote-only documents
- **WHEN** a user runs `reffy remote push --prune`
- **AND** the push passes the mass-deletion guard
- **THEN** the CLI imports the added and updated documents with `replace_missing` disabled
- **AND** the CLI then deletes each remote-only path through the project document delete endpoint
- **AND** unchanged documents remain on the remote without being sent
- **AND** the output lists each deleted path

#### Scenario: Pruning push fails partway
- **WHEN** a pruning push has imported its documents
- **AND** a delete request for a remote-only path fails
- **THEN** the command fails and reports which remote-only paths were deleted and which remain
- **AND** the CLI does not update `last_imported_at` in local linkage state
- **AND** running the same push again sends no documents that the first run already published and deletes the remaining paths

#### Scenario: Remote-only path is locked or already gone
- **WHEN** a pruning push deletes a remote-only path
- **AND** the remote returns not found because the path is already gone
- **THEN** the CLI treats the path as deleted
- **AND WHEN** the remote refuses the delete because another owner holds an active lock on the path
- **THEN** the CLI handles it as a failed delete, reporting the path as remaining

#### Scenario: Newly introduced Reffy directories are published
- **WHEN** multi-workspace membership introduces or relies on new `.reffy/` directories or planning documents
- **AND** a user runs `reffy remote push` for a selected workspace id
- **THEN** those `.reffy/` paths are included in the push plan when they are part of the local Reffy workspace
- **AND** the selected Paseo backend target receives each of those documents that is new or changed for that workspace projection

#### Scenario: Push response is incomplete
- **WHEN** a remote push import response omits required source identity, workspace projection identity, or import metadata
- **OR** a delete request fails with any status other than success or not found
- **THEN** the command fails
- **AND** the CLI does not report the push as a successful synchronization
- **AND** the failure message identifies the missing response detail

### Requirement: Push Plan Preview
`reffy remote push` SHALL compute a push plan before importing, classifying each path as add, update, unchanged, or delete relative to the selected remote project, and SHALL support a dry run that prints the plan without mutating remote or local state. A path SHALL be classified as unchanged only when the remote document's content is identical to the local content and the remote content type, when reported, matches the content type the CLI would send.

#### Scenario: Push computes a plan before importing
- **WHEN** a user runs `reffy remote push`
- **THEN** the CLI reads the remote project's document listing before importing
- **AND** the output includes add, update, unchanged, and delete counts
- **AND** text output lists added and to-be-deleted paths

#### Scenario: Content type differs with identical content
- **WHEN** a remote document has the same content as its local counterpart
- **AND** the remote listing reports a content type different from the one the CLI infers for that path
- **THEN** the push plan classifies the path as updated and the push sends it

#### Scenario: Remote content is unavailable
- **WHEN** the remote listing omits the content of a document that exists locally
- **THEN** the push plan classifies the path as updated and the push sends it

#### Scenario: Dry run makes no changes
- **WHEN** a user runs `reffy remote push --dry-run`, with or without `--prune`
- **THEN** the CLI prints the push plan for the requested mode
- **AND** the CLI does not register the project, import documents, or delete documents
- **AND** the CLI does not update `last_imported_at` in local linkage state
- **AND** the output states that it was a dry run

#### Scenario: Dry run output is machine-readable
- **WHEN** a user runs `reffy remote push --dry-run --output json`
- **THEN** the JSON payload includes the mode, a `dry_run: true` marker, and arrays of added, updated, and deleted paths

### Requirement: Mass-Deletion Guard
`reffy remote push --prune` SHALL refuse to run when planned deletions other than verified archive moves exceed 5% of the selected project's pre-push remote document count, unless the user also passes `--force`. The CLI SHALL verify an archive move only when a remote-only document under `.reffy/reffyspec/changes/<change-id>/<relative-path>` has identical content to a document in the outgoing snapshot under `.reffy/reffyspec/changes/archive/<YYYY-MM-DD>-<change-id>/<relative-path>`. Dry runs and real pushes SHALL use the same verification and guard calculation. Prune reporting SHALL retain the complete deletion list and identify the verified move paths and the deletion count used by the guard in text and JSON.

#### Scenario: Verified archive cleanup exceeds the threshold by raw count
- **WHEN** a user runs `reffy remote push --prune` without `--force`
- **AND** all seven planned deletions in a 59-document remote project have verified archive counterparts in the outgoing snapshot
- **THEN** the guard counts zero deletions and allows the push
- **AND** each archive counterpart is on the remote after the push, sent when it is new or changed and left in place when it is already present with identical content
- **AND** the output lists all seven deleted paths and identifies each as a verified archive move

#### Scenario: An archive counterpart cannot be verified
- **WHEN** a planned deletion has an archive candidate with a different change ID, relative path, or content
- **OR** the remote source content is unavailable or the matching archive copy is absent from the outgoing snapshot
- **THEN** the CLI counts that deletion toward the threshold
- **AND** a deletion of an existing archive path also counts toward the threshold

#### Scenario: Pruning push exceeds the deletion threshold
- **WHEN** a user runs `reffy remote push --prune` without `--force`
- **AND** the count after excluding verified moves exceeds 5% of the project's pre-push remote documents
- **THEN** the command fails before registering the project, importing any document, or deleting any document
- **AND** the output lists every path that would have been deleted and explains that `--force` overrides the guard

#### Scenario: Mixed deletions are at the threshold
- **WHEN** a pruning push contains verified moves and other planned deletions
- **AND** the other deletions account for exactly 5% of the project's pre-push remote documents
- **THEN** the guard allows the push and includes both kinds of deletion in the plan

#### Scenario: Pruning dry run shows how the guard applies
- **WHEN** a user previews a pruning push with `--dry-run`
- **THEN** the output includes the full deletion list, the verified archive move paths, the count used by the guard, and the guard result
- **AND** the preview leaves remote documents and local linkage state unchanged

#### Scenario: Forced pruning push exceeds the threshold
- **WHEN** a user runs `reffy remote push --prune --force`
- **AND** the count after excluding verified moves exceeds the threshold
- **THEN** the push proceeds with pruning
- **AND** the output lists each deleted path

#### Scenario: Force is passed without prune
- **WHEN** a user runs `reffy remote push --force` without `--prune`
- **THEN** the command fails before any network request
- **AND** the output explains that `--force` only applies to pruning pushes
