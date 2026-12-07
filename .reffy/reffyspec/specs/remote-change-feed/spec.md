# remote-change-feed Specification

## Purpose
TBD - created by archiving change add-remote-change-feed. Update Purpose after archive.

## Requirements

### Requirement: Remote Change Feed Command
`reffy remote changes` SHALL read the selected workspace's change feed and print each entry's sequence number, change kind, project, path, and digest, followed by the cursor to use for the next read. It SHALL read every project in the workspace unless `--project-id` is given, SHALL accept `--since`, `--limit`, and `--prefix`, and SHALL NOT write remote or local state.

#### Scenario: Reading changes after a cursor
- **WHEN** a user runs `reffy remote changes --since 41 --workspace-id nuveris-v1`
- **AND** the backend returns entries 42 through 45 with `has_more` false and `latest_seq` 45
- **THEN** the CLI prints the four entries in ascending order
- **AND** the output gives 45 as the next cursor

#### Scenario: Starting without a cursor
- **WHEN** a user runs `reffy remote changes` without `--since`
- **THEN** the CLI requests the feed without a cursor and prints the workspace's current `latest_seq` as the cursor to start from
- **AND** the CLI prints no entries

#### Scenario: A filtered page with no matches still advances the cursor
- **WHEN** a user runs `reffy remote changes --since 41 --prefix .reffy/artifacts/reconstitution-`
- **AND** the backend returns no entries with `has_more` false and `latest_seq` 47
- **THEN** the output reports no changes and gives 47 as the next cursor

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

#### Scenario: Invalid options are rejected before any request
- **WHEN** a user passes `--since -1`, `--since abc`, `--limit 0`, or `--limit 1001`
- **THEN** the command fails before any network request
- **AND** the message names the option and its allowed range

#### Scenario: Reading changes writes nothing
- **WHEN** a user runs `reffy remote changes` with any options
- **THEN** the CLI makes no request that writes to the remote
- **AND** does not modify `.reffy/state/` or any other local file

### Requirement: Change Feed Response Validation
The CLI SHALL validate a change-feed response against the contract revision it was built for before reporting it. It SHALL fail with a message naming the problem when the response omits `changes`, `latest_seq`, `has_more`, or `next_since`; when an entry is missing a required field or has a `seq` outside `since < seq <= latest_seq`; when entries are not strictly ascending; or when `next_since` is not the last returned `seq` while `has_more` is true and `latest_seq` otherwise.

#### Scenario: Entries out of order
- **WHEN** the backend returns entries whose sequence numbers are not strictly ascending
- **THEN** the command fails
- **AND** the message identifies the out-of-order sequence numbers

#### Scenario: Cursor does not follow the paging rule
- **WHEN** the backend returns `has_more` false with `latest_seq` 47 and `next_since` 45
- **THEN** the command fails
- **AND** the message says `next_since` must equal `latest_seq` when `has_more` is false

#### Scenario: Response is missing cursor fields
- **WHEN** the backend response omits `next_since`
- **THEN** the command fails
- **AND** the message names `next_since` as missing

### Requirement: Change Feed Availability Errors
The CLI SHALL distinguish a backend without a change feed and a rejected query from other remote failures, and SHALL say how to proceed in each case.

#### Scenario: Backend predates the change feed
- **WHEN** the change-feed route returns 404
- **THEN** the command fails
- **AND** the message says the workspace backend does not offer a change feed yet and needs the paseo-core upgrade

#### Scenario: Backend rejects the query
- **WHEN** the backend returns 400 with `error: "invalid_change_query"`
- **THEN** the command fails and includes the backend's message
- **AND** notes that a cursor above the current `latest_seq` usually belongs to a different workspace
