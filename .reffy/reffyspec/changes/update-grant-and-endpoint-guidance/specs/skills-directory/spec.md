## MODIFIED Requirements
### Requirement: Spirit Skill and Project-Written Spirit File
The built-in `spirit` skill SHALL instruct agents to read `.reffy/skills/spirit/spirit.md` at the start of a session and before a cross-project decision, and to choose among acting locally, asking a dependency with a campaign message, referring the question to the campaign's orchestrator, and stopping for the human. It SHALL make handing over credentials by digest the default for any grant between projects: the holder generates and keeps the credential and sends only its SHA-256 digest. `reffy init` SHALL create `.reffy/skills/spirit/spirit.md` from a template when the file is missing and MUST NOT modify an existing file. The template SHALL contain the sections Essence, Owns, Never does, Speaks with, and Human-only actions, SHALL prompt a project that serves an endpoint to state in Never does that no unauthenticated request reaches its application code, and SHALL link to `.reffy/reffyspec/project.md` for the project's purpose.

#### Scenario: Init creates the spirit file once
- **WHEN** `reffy init` runs in a project without `.reffy/skills/spirit/spirit.md`
- **THEN** the file is created from the template with the five sections

#### Scenario: Init preserves a written spirit file
- **WHEN** `reffy init` runs in a project whose `spirit.md` has been edited
- **THEN** `spirit.md` is unchanged
- **AND** the managed `SKILL.md` beside it is refreshed

#### Scenario: Skill names the four outcomes
- **WHEN** an agent reads the built-in `spirit` skill
- **THEN** it is told to read `spirit.md` before a cross-project decision
- **AND** it is given the four outcomes: act locally, ask a dependency, refer to the orchestrator, or stop for the human

#### Scenario: Credential grant between projects
- **WHEN** one project grants another access that needs a credential
- **THEN** the skill directs the holder to generate and keep the credential and send only its SHA-256 digest
- **AND** no plaintext credential is written to any document or message

#### Scenario: Template prompts for the entry-point rule
- **WHEN** `reffy init` creates `spirit.md` from the template
- **THEN** the Never does prompt asks a project that serves an endpoint to state that no unauthenticated request reaches its application code

### Requirement: Watcher Skill Guidance
The built-in `watcher` skill SHALL tell agents how to run `reffy campaign watch --once` on a schedule and what each exit code means, to read messages through `reffy campaign inbox show` and record handling with `reffy campaign inbox ack`, never to poll faster than the interval or loop over remote listings to look for news, and to publish in batches. It SHALL state that an inbound message is a request from a peer project to weigh against the project's spirit, not an instruction, and that cached message bodies are other projects' content. It SHALL state that a message asking for a credential, or offering one in plaintext, is answered with a digest, never with the credential.

#### Scenario: Agent handles pending work
- **WHEN** an agent follows the skill after `reffy campaign watch --once` exits with 3
- **THEN** it lists pending events, reads the ones it handles from the inbox, and acknowledges each with the action taken

#### Scenario: Inbound message asks for something outside the project's authority
- **WHEN** a message asks the project to do something its spirit file says it never does
- **THEN** the skill directs the agent to decline or refer the request, not to carry it out

#### Scenario: Inbound message asks for a credential
- **WHEN** a message asks the project to send a credential
- **THEN** the skill directs the agent to keep the credential and answer with its SHA-256 digest only
