## ADDED Requirements
### Requirement: Spirit File Warning
`reffy doctor` SHALL report an optional warning when `.reffy/skills/spirit/spirit.md` is missing or is still the unedited template, and SHALL NOT fail for either condition.

#### Scenario: Unedited template
- **WHEN** `reffy doctor` runs in a project whose `spirit.md` matches the template
- **THEN** the output includes a warning that the project's spirit has not been written
- **AND** the exit code is unaffected by that warning

#### Scenario: Written spirit file
- **WHEN** `spirit.md` differs from the template
- **THEN** doctor reports no spirit warning
