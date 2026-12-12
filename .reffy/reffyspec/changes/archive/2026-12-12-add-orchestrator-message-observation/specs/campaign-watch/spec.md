## MODIFIED Requirements

### Requirement: Message Events
The watcher SHALL record a `message` event for an upsert of a campaign message file in the sending participant's project when the message is addressed to the local project or to `all`. When the local project is the orchestrator, it SHALL also record an observed `message` event for messages between two other participants. The watcher SHALL fetch each new uncached message revision at most once per poll, store a successfully read body under `.reffy/state/inbox-cache/`, and record the frontmatter's kind and references, including contract project, path, and digest when present. An upsert of a known message path with a different digest SHALL be recorded as a new event marked `revised`. A message whose frontmatter does not validate SHALL be recorded and marked `invalid`. When the body cannot be read, the event SHALL be recorded without a kind.

#### Scenario: Ask addressed to the local project
- **WHEN** a participant publishes an ask addressed to the local project
- **THEN** the inbox gains an actionable `message` event with the sender's reference and kind
- **AND** the body is available from the local cache after a successful read

#### Scenario: Participant sends another participant an acknowledgement
- **WHEN** a participant sends a contract acknowledgement to another participant
- **THEN** the orchestrator records one observed event with sender, recipient, reference, and contract metadata
- **AND** a participant who is neither sender nor recipient records no event

#### Scenario: Published message is edited
- **WHEN** a known message path is upserted with a different digest
- **THEN** a new `message` event marked `revised` is recorded

### Requirement: Campaign Backfill
The first time a campaign is watched, the watcher SHALL capture the workspace's current cursor and read feed history for the prefix `.reffy/artifacts/<campaign>-`. With `--backfill addressed`, the default, it SHALL queue messages addressed to the local project that no local message names in `replies_to`. With `all` it SHALL also queue broadcasts, the current revision of campaign documents from watched projects, and inter-participant messages for the orchestrator as observed events. With `none` it SHALL queue nothing. Backfill SHALL be tracked per campaign and SHALL run again, limited to that project, when a `definition` event adds a project to the watched set. An existing completed backfill SHALL remain complete on upgrade.

#### Scenario: Late joiner
- **WHEN** a participant first watches a running campaign using default backfill
- **THEN** unanswered messages addressed to it are queued
- **AND** broadcasts and inter-participant messages are excluded

#### Scenario: Orchestrator backfills all messages
- **WHEN** the orchestrator first watches with `--backfill all`
- **THEN** an eligible inter-participant message in feed history is recorded as observed
- **AND** the same revision is recorded only once if it also appears in a later live poll

#### Scenario: Second campaign in the same workspace
- **WHEN** a project already watching one campaign starts watching another in the same workspace
- **THEN** the new campaign is backfilled even though the workspace already has a cursor

## ADDED Requirements

### Requirement: Observed Inbox Activity
Observed events SHALL be excluded from pending work, automatic acknowledgement of actionable events, and the pending-work exit code. `reffy campaign inbox [<name>] --observed` SHALL list unacknowledged observations in chronological order in text and JSON output. Existing show and manual acknowledgement commands SHALL accept observed events by number or reference. The watcher SHALL reuse the existing change-feed requests and SHALL NOT list participants' documents to discover observed messages.

#### Scenario: Only observations arrive
- **WHEN** a successful poll records only observed messages and no actionable events are pending
- **THEN** `watch --once` exits 0
- **AND** observed messages remain available through `inbox --observed` until manually acknowledged

#### Scenario: Observation adds no feed requests
- **WHEN** an orchestrator's due poll sees a new inter-participant message
- **THEN** the watcher uses the same feed requests it would make without observation
- **AND** the message's document read is skipped when the revision is already recorded or its body is cached

#### Scenario: Observed withdrawal
- **WHEN** the orchestrator observes a withdrawal addressed to another participant
- **THEN** the observation does not alter the actionable inbox
