## MODIFIED Requirements
### Requirement: Managed Skill Scaffolding on Init
`reffy init` SHALL create `.reffy/skills/` and write the eight built-in managed skills with standard-conforming headers and independently useful descriptions. Re-running init SHALL refresh CLI-owned built-ins and SHALL NOT modify user-owned skill content or implicitly create native exports.

#### Scenario: Fresh initialization
- **WHEN** a workspace is initialized
- **THEN** standard-conforming `create-artifact`, `create-change`, `archive-change`, `supersede-change`, `inspect-specs`, `sync-remote`, `diagnose`, and `spirit` skills are written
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
### Requirement: Spirit Skill and Project-Written Spirit File
The built-in `spirit` skill SHALL instruct agents to read `.reffy/skills/spirit/spirit.md` at the start of a session and before a cross-project decision, and to choose among acting locally, asking a dependency with a campaign message, referring the question to the campaign's orchestrator, and stopping for the human. `reffy init` SHALL create `.reffy/skills/spirit/spirit.md` from a template when the file is missing and MUST NOT modify an existing file. The template SHALL contain the sections Essence, Owns, Never does, Speaks with, and Human-only actions, and SHALL link to `.reffy/reffyspec/project.md` for the project's purpose.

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
