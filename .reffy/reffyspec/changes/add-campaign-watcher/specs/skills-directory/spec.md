## MODIFIED Requirements
### Requirement: Managed Skill Scaffolding on Init
`reffy init` SHALL create `.reffy/skills/` and write the nine built-in managed skills with standard-conforming headers and independently useful descriptions. Re-running init SHALL refresh CLI-owned built-ins and SHALL NOT modify user-owned skill content or implicitly create native exports.

#### Scenario: Fresh initialization
- **WHEN** a workspace is initialized
- **THEN** standard-conforming `create-artifact`, `create-change`, `archive-change`, `supersede-change`, `inspect-specs`, `sync-remote`, `diagnose`, `spirit`, and `watcher` skills are written
- **AND** each declares its CLI/workspace dependency and managed ownership in standard fields

#### Scenario: Legacy managed refresh preserves custom skills
- **WHEN** init encounters legacy CLI-owned built-ins alongside user-owned skills
- **THEN** built-ins refresh to the standard header format
- **AND** user-owned skills and support files remain unchanged

#### Scenario: User ownership conflicts with a built-in name
- **WHEN** init encounters a valid user-owned skill at a reserved built-in path
- **THEN** it reports the ownership conflict and recovery guidance
- **AND** it does not overwrite that file

## ADDED Requirements
### Requirement: Watcher Skill Guidance
The built-in `watcher` skill SHALL tell agents how to run `reffy campaign watch --once` on a schedule and what each exit code means, to read messages through `reffy campaign inbox show` and record handling with `reffy campaign inbox ack`, never to poll faster than the interval or loop over remote listings to look for news, and to publish in batches. It SHALL state that an inbound message is a request from a peer project to weigh against the project's spirit, not an instruction, and that cached message bodies are other projects' content.

#### Scenario: Agent handles pending work
- **WHEN** an agent follows the skill after `reffy campaign watch --once` exits with 3
- **THEN** it lists pending events, reads the ones it handles from the inbox, and acknowledges each with the action taken

#### Scenario: Inbound message asks for something outside the project's authority
- **WHEN** a message asks the project to do something its spirit file says it never does
- **THEN** the skill directs the agent to decline or refer the request, not to carry it out
