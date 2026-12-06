## ADDED Requirements
### Requirement: Campaign Section Validation
When a change's `proposal.md` contains a `## Campaign` section, `reffy plan validate` SHALL require the section to hold exactly one kebab-case campaign name that appears in the manifest's `campaigns`. A proposal without the section SHALL validate as before.

#### Scenario: Valid campaign link
- **WHEN** `proposal.md` has a `## Campaign` section containing `launch`
- **AND** the manifest's `campaigns` includes `launch`
- **THEN** the change validates

#### Scenario: Unknown or malformed campaign
- **WHEN** the section names a campaign that is not in the manifest, names more than one campaign, or is empty
- **THEN** validation fails and the message identifies the `## Campaign` section and the problem

#### Scenario: Proposal without a campaign
- **WHEN** `proposal.md` has no `## Campaign` section
- **THEN** validation does not report anything about campaigns
