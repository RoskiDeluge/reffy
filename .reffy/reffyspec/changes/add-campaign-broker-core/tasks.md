## 1. Definition and membership
- [x] 1.1 Add campaign types and a `src/campaign.ts` module: definition parsing and validation, the fixed `<name>-` artifact prefix, and message file name parsing.
- [x] 1.2 Add the optional `campaigns` array to the manifest type, validation, and rewrite paths, and preserve it through reindex.
- [x] 1.3 Validate local definitions in `reffy validate`: field shapes, participants and `depends_on`, the artifact prefix, the workspace, and that `orchestrator` is the local project.

## 2. Commands
- [x] 2.1 `reffy campaign init <name>` with `--workspace-id`, `--goal`, and `--workplan`: write the skeleton definition and the manifest entry, refuse an existing definition, and make no network request.
- [x] 2.2 `reffy campaign join <name> --orchestrator <project>`: read the published definition through the existing remote linkage, check the orchestrator and participant listing, and write the manifest entry only on success.
- [x] 2.3 `reffy campaign message new <name>` with `--to`, `--kind`, `--slug`, and the reference options (`--replies-to`, `--corrects`, `--withdraws`, and `--contract-project`, `--contract-path`, `--contract-digest`): assign the next number from the local tree, write the file, and reindex.
- [x] 2.4 `reffy campaign close <name>`: orchestrator only, set `state` and `closed_at`.
- [x] 2.5 Text and JSON output and usage text for the `campaign` command group.

## 3. Messages and linked changes
- [x] 3.1 Validate campaign message files in `reffy validate`: name pattern, sender, frontmatter kind and required fields, and reference formats. Leave messages of unknown campaigns alone.
- [x] 3.2 `reffy plan create --campaign <name>` writes the `## Campaign` section after checking the manifest.
- [x] 3.3 `reffy plan validate` checks the `## Campaign` section when present.

## 4. Tests
- [x] 4.1 Unit tests for definition validation, message name parsing, frontmatter validation for each kind, and next-number assignment with gaps and multiple recipients.
- [x] 4.2 Integration tests: `init` and its refusal to overwrite, `join` against a fake backend (success, not listed, wrong orchestrator, missing definition), `message new` numbering and option checks, and `close` by orchestrator and participant.
- [x] 4.3 Integration tests: `plan create --campaign` and `plan validate` with valid, unknown, and malformed sections, and existing manifests, changes, and reconstitution-style messages still validating.

## 5. Docs and release
- [x] 5.1 Document the `campaign` commands in usage text and the managed instructions, and add a `CHANGELOG.md` entry under Unreleased.

## 6. Verification
- [x] 6.1 Run `pnpm check`, `pnpm build`, and `pnpm test`.
- [x] 6.2 Run `reffy plan validate add-campaign-broker-core`.
- [x] 6.3 In two scratch repositories linked to a test workspace, create a campaign, publish it, join it from the second, send an ask and an answer, and validate both trees.
