# campaign-watch Specification

## Purpose
TBD - created by archiving change add-campaign-watcher. Update Purpose after archive.

## Requirements

### Requirement: Campaign Watch Command
`reffy campaign watch [<name>]` SHALL watch the named campaign, or every active campaign in the manifest's `campaigns` when no name is given, with `--once` for a single pass and `--loop` to repeat until interrupted. Each poll SHALL make one change-feed read per workspace after that workspace's saved cursor, following further pages while the feed reports more, and SHALL filter entries locally. A workspace is due when its interval has passed since its last poll; the interval SHALL be the shortest `poll_interval_minutes` among its watched campaigns and MUST NOT be less than five minutes. A run for a workspace that is not due MUST NOT make a request unless `--force` is given. After a failed poll the wait SHALL double, up to four hours, and a successful poll SHALL reset it.

#### Scenario: One request per workspace
- **WHEN** a project in two campaigns of one workspace runs a due poll with no new entries
- **THEN** the watcher makes one feed request

#### Scenario: Not due
- **WHEN** `reffy campaign watch --once` runs before the workspace's interval has passed
- **THEN** no request is made
- **AND** the exit code reflects the inbox as it stands

#### Scenario: Interval floor
- **WHEN** a campaign's definition sets `poll_interval_minutes` to 1
- **THEN** the watcher polls that workspace no more often than every five minutes

#### Scenario: Backend without the feed
- **WHEN** the workspace backend does not offer the change feed
- **THEN** the command reports that the backend needs the change feed and makes no listing or document requests in its place

### Requirement: Watch Exit Codes
`reffy campaign watch --once` SHALL exit 0 when no events are pending, 3 when events are pending, 4 when the poll failed and no events are pending, and 1 for a usage or configuration error. In text output it SHALL print nothing when no events are pending.

#### Scenario: Pending work from an earlier run
- **WHEN** a run finds no new entries and the inbox holds an unacknowledged event
- **THEN** the exit code is 3

#### Scenario: Poll fails with pending work
- **WHEN** the feed read fails and the inbox holds an unacknowledged event
- **THEN** the exit code is 3 and the failure is reported

#### Scenario: Poll fails with nothing pending
- **WHEN** the feed read fails and nothing is pending
- **THEN** the exit code is 4

### Requirement: Watched Projects
For each campaign the watcher SHALL watch every participant when the local project is the orchestrator, and otherwise the orchestrator and the projects the local project lists in `depends_on`. Messages addressed to the local project SHALL count from any participant, and acknowledged contracts SHALL be followed in whichever project publishes them. Feed entries from the local project SHALL be ignored.

#### Scenario: Orchestrator sees a participant it does not depend on
- **WHEN** a participant the orchestrator does not depend on updates a campaign document
- **THEN** the orchestrator's watcher records an event

#### Scenario: Participant ignores an unrelated participant's documents
- **WHEN** a participant outside the local project's `depends_on` updates a campaign document
- **THEN** the local watcher records no `document` event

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

### Requirement: Definition, Change, and Document Events
The watcher SHALL record a `definition` event when the orchestrator's definition is upserted, refresh its cached copy, and stop watching a campaign whose state becomes `closed`; a deleted definition SHALL be reported as an error. It SHALL record a `change` event for upserts under a change directory in a watched project when that change's `proposal.md` names the campaign in its `## Campaign` section, reading the proposal the first time the change id is seen and again when `proposal.md` changes, and grouping one poll's entries for a change into one event that lists the changed paths. Upserts under the archive path of a change known to name the campaign SHALL produce one event marked `archived`; for a change the watcher has not seen before, it SHALL read the archived `proposal.md` once to decide. It SHALL record a `document` event for any other upsert under `.reffy/artifacts/<campaign>-` in a watched project.

#### Scenario: One event per change per poll
- **WHEN** a watched project pushes six files of a campaign-linked change
- **THEN** the inbox gains one `change` event listing the six paths

#### Scenario: Campaign section added later
- **WHEN** a change first seen without a `## Campaign` section later has its `proposal.md` updated to name the campaign
- **THEN** that update is recorded as a `change` event

#### Scenario: Change archived before the watcher saw it
- **WHEN** a watched project archives a campaign-linked change whose earlier revisions predate the watcher
- **THEN** the watcher reads the archived proposal once
- **AND** the inbox gains one `change` event marked `archived`

#### Scenario: Campaign closes
- **WHEN** the orchestrator publishes the definition with state `closed`
- **THEN** a `definition` event is recorded
- **AND** later polls no longer record events for that campaign

### Requirement: Contract Events
The watcher SHALL treat the project, path, and digest of the local project's latest `ack` message for each contract as acknowledged. It SHALL record a `contract` event marked `revised` when that path is upserted with a different digest, `moved` when the path is deleted and the same poll shows the acknowledged digest at the matching archive path, and `removed` when the path is deleted with no such copy. After a `moved` event the watcher SHALL follow the new path. A path that is an acknowledged contract SHALL NOT also appear in a `change` event.

#### Scenario: Acknowledged contract is revised
- **WHEN** a provider updates a design the local project acknowledged
- **THEN** the inbox gains a `contract` event marked `revised` with the new digest

#### Scenario: Provider archives the change
- **WHEN** the acknowledged path is deleted and the same content appears under the change's archive path
- **THEN** the inbox gains a `contract` event marked `moved`
- **AND** a later revision at the archive path is recorded as `revised`

### Requirement: Inbox Records
The inbox SHALL be the append-only file `.reffy/state/inbox.jsonl`, holding event records and acknowledgment records. An event id SHALL be `<campaign>:<project>:<path>@<digest>`, or for a grouped `change` event the change id with the last feed sequence in its group, and each event SHALL also carry a local number. The watcher MUST NOT append an event whose id is already present, MUST append events before saving the cursor, and SHALL hold `.reffy/state/watch.lock` while polling so that a second process skips the poll. An event SHALL be pending until an acknowledgment record names it. Readers SHALL ignore duplicate ids.

#### Scenario: Crash before the cursor is saved
- **WHEN** a run appends events and stops before saving the cursor
- **THEN** the next run re-reads the same entries and appends nothing new

#### Scenario: Overlapping runs
- **WHEN** a second watcher starts while one is polling
- **THEN** the second makes no request and reports the inbox as it stands

#### Scenario: Pending across runs
- **WHEN** an event is recorded and not acknowledged
- **THEN** it is listed as pending by every later run until it is acknowledged

### Requirement: Inbox Commands
`reffy campaign inbox [<name>]` SHALL list pending events oldest first with the kind and references of messages. `reffy campaign inbox show <n|ref>` SHALL print an event and, for a message, its cached body, fetching the body when it is not cached. `reffy campaign inbox ack <n|ref>... --action <text>` SHALL append an acknowledgment record for each named event. Each command SHALL accept an event's local number or a message reference and SHALL support text and JSON output.

#### Scenario: Acknowledge by message reference
- **WHEN** a user runs `reffy campaign inbox ack pppr/001 --action "no action"`
- **THEN** the event for that message is no longer pending
- **AND** the action text is recorded

#### Scenario: Show a cached message
- **WHEN** a user runs `reffy campaign inbox show 14` for a cached message
- **THEN** the body is printed without a network request

### Requirement: Automatic Acknowledgment
`reffy campaign message new --replies-to <ref>` SHALL acknowledge the pending `message` event for that reference. A new local `ack` message SHALL acknowledge the pending `contract` event for its project and path. An inbound notice that withdraws an ask SHALL acknowledge that ask's pending event, and the notice itself SHALL still be recorded.

#### Scenario: Answering closes the ask
- **WHEN** the local project sends an answer with `--replies-to pppr/001`
- **THEN** the event for `pppr/001` is acknowledged with the answer's reference

#### Scenario: Withdrawn ask
- **WHEN** a notice withdrawing `pppr/001` arrives while that ask is pending
- **THEN** the ask's event is acknowledged as withdrawn
- **AND** the notice is recorded as its own event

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

### Requirement: Cached Definitions in Campaign List
`reffy campaign list` SHALL use the watcher's cached definition for a campaign when one exists, making no request for that campaign.

#### Scenario: List after watching
- **WHEN** a participant that has watched a campaign runs `reffy campaign list`
- **THEN** the role and state come from the cached definition
- **AND** no network request is made for that campaign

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
