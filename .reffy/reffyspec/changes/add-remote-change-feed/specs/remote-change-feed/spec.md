## ADDED Requirements
### Requirement: Remote Change Feed Command
`reffy remote changes` SHALL read the selected workspace's change feed and print each entry's sequence number, change kind, project, path, and digest, followed by the cursor to use for the next read. It SHALL read every project in the workspace unless `--project-id` is given, SHALL accept `--since`, `--limit`, and `--prefix`, and SHALL NOT write remote or local state.

#### Scenario: Reading changes after a cursor
- **WHEN** a user runs `reffy remote changes --since 41 --workspace-id nuveris-v1`
- **AND** the backend returns entries 42 through 45 with `has_more` false and `latest_seq` 45
- **THEN** the CLI prints the four entries in ascending order
- **AND** the output gives 45 as the next cursor

#### Scenario: Starting without a cursor
- **WHEN** a user runs `reffy remote changes` without `--since`
- **THEN** the CLI prints the workspace's current `latest_seq` as the cursor to start from
- **AND** the CLI prints no entries

#### Scenario: Narrowing to a project or prefix
- **WHEN** a user passes `--project-id nuveris --prefix .reffy/artifacts/reconstitution-`
- **THEN** the CLI sends both filters to the backend
- **AND** prints only the entries the backend returns for them

#### Scenario: Machine-readable output
- **WHEN** a user runs `reffy remote changes --since 0 --output json`
- **THEN** the JSON payload includes the workspace id, the requested filters, the entries, `latest_seq`, `has_more`, and `next_since`

#### Scenario: More entries than one page
- **WHEN** the backend returns `has_more` true
- **THEN** the output states that more entries are available
- **AND** gives the next cursor to request them

#### Scenario: Reading changes writes nothing
- **WHEN** a user runs `reffy remote changes` with any options
- **THEN** the CLI makes no request that writes to the remote
- **AND** does not modify `.reffy/state/` or any other local file

### Requirement: Change Feed Response Validation
The CLI SHALL validate a change-feed response before reporting it and SHALL fail with a message naming the problem when entries are out of order, at or below the requested cursor, missing required fields, or when the response omits `latest_seq`, `has_more`, or `next_since`.

#### Scenario: Entries out of order
- **WHEN** the backend returns entries whose sequence numbers are not strictly ascending
- **THEN** the command fails
- **AND** the message identifies the out-of-order sequence numbers

#### Scenario: Response is missing cursor fields
- **WHEN** the backend response omits `next_since`
- **THEN** the command fails
- **AND** the message names `next_since` as missing

### Requirement: Change Feed Availability Errors
The CLI SHALL distinguish a backend without a change feed and an expired cursor from other remote failures, and SHALL say how to proceed in each case.

#### Scenario: Backend predates the change feed
- **WHEN** the change-feed route returns 404
- **THEN** the command fails
- **AND** the message says the workspace backend does not offer a change feed yet and needs the paseo-core upgrade

#### Scenario: Cursor is older than the retained feed
- **WHEN** the backend returns 410 with `error: "cursor_expired"` and `oldest_seq`
- **THEN** the command fails
- **AND** the message reports `oldest_seq` and tells the user to rebuild a baseline with `reffy remote ls` before continuing from the current cursor
