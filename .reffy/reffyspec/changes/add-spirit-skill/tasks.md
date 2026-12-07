## 1. Spirit skill
- [x] 1.1 Add the managed `spirit` skill definition: description, commands, and a body with the four outcomes and when to read the spirit file.
- [x] 1.2 Have `reffy init` create `.reffy/skills/spirit/spirit.md` from the template when missing, and leave an existing file untouched.
- [x] 1.3 Update the managed-skill count and names wherever they are listed (init output, tests, managed instructions).

## 2. Campaign list
- [x] 2.1 Add `reffy campaign list` with text and JSON output: name, workspace, orchestrator, state, and local role for each manifest campaign.
- [x] 2.2 Read the local definition for campaigns this project orchestrates, fetch the published definition otherwise, and report role and state as unknown with a warning when it cannot be read.
- [x] 2.3 Register the command for skill validation and add it to usage text.

## 3. Doctor
- [x] 3.1 Add an optional doctor check that warns when `spirit.md` is missing or matches the template.

## 4. Tests and docs
- [x] 4.1 Tests: init creates the template once and preserves edits, the skill validates, and the ownership conflict still applies to a user-owned `spirit` skill.
- [x] 4.2 Tests: `campaign list` as orchestrator, as participant against a fake backend, with an unreadable definition, and with no campaigns.
- [x] 4.3 Tests: the doctor warning for a missing, unedited, and edited `spirit.md`.
- [x] 4.4 Add a `CHANGELOG.md` entry under Unreleased, including the upgrade note about a user-owned `spirit` skill.

## 5. Verification
- [x] 5.1 Run `pnpm check`, `pnpm build`, and `pnpm test`.
- [x] 5.2 Run `reffy plan validate add-spirit-skill` and `reffy validate`.
- [x] 5.3 Run `reffy init` in this repository and write Reffy's own `spirit.md`.
