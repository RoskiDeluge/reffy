# Changelog

User-facing changes to Reffy. Add notes under Unreleased as changes land; release preparation moves them into a dated version section.

Earlier releases are available in the [GitHub release history](https://github.com/RoskiDeluge/reffy/releases).

## [Unreleased]

## [1.14.0] - 2026-12-12

### Added
- Campaign orchestrators can use `reffy campaign inbox --observed` to review messages exchanged between other participants, including contract acknowledgements. Observations stay out of pending work, and an orchestrator's first `--backfill all` includes them.

### Upgrading
- Run `reffy init` in each project after upgrading to refresh the managed watcher skill. Existing campaign memberships, watcher cursors, and completed backfills are preserved.

## [1.13.0] - 2026-12-08

### Changed
- **Breaking:** `reffy plan create` requires `--artifacts <files>` or `--all` when the manifest has artifacts. Without either it fails before writing anything and lists the indexed artifacts. It no longer links a new change to every artifact by default. The output reports how many artifacts were linked out of how many are indexed, and warns when `--all` links them all. A repository with no artifacts needs neither option.
- `reffy remote push` sends only the documents its plan marks as added or updated, so push counts reflect real content changes rather than the size of the local tree. Output adds an unchanged count, `imported` counts documents sent, and a push with nothing to add, update, or delete makes no remote changes and leaves `last_imported_at` as it was.
- `reffy remote push --prune` deletes each remote-only path individually after the import instead of importing with `replace_missing`. If a delete fails, the push exits non-zero and lists which paths were deleted and which remain; rerunning the push finishes the deletes without resending documents. A remote-only path locked by another owner now stops the prune instead of being deleted.
- A document whose content is unchanged but whose remote content type differs from the local one is now sent as an update.
- `reffy remote init --provision` sends `PASEO_PROVISIONING_TOKEN` when it creates a pod as well as when it creates the manager actor, and requires it before any request whenever either will be created. A rejected or unconfigured credential on pod creation gets the provisioning-specific error. This prepares for paseo-core requiring a credential for pod creation; deployments that do not yet require one ignore the header.
- The `sync-remote` skill gains a Trust section. Projects inside Paseo are trusted, and the token is what keeps outsiders out, so it belongs only in the shell, the member's `.env`, or the team secret store. Members still publish only their own project's documents.

### Added
- `reffy remote changes` reads the workspace change feed: content changes and deletes after a cursor, across every project by default, narrowed with `--project-id` or `--prefix`, and paged with `--limit`. Without `--since` it prints the current cursor. It writes nothing locally or remotely. It requires a Paseo backend with the change feed (paseo-core `reconstitute-workspace-change-feed`); older backends get an explanatory error.
- Campaigns: a cross-project coordination primitive for a shared workspace.
  - `reffy campaign init <name>` creates `.reffy/campaigns/<name>.json`, owned by the orchestrator, and records the campaign in the manifest. `reffy campaign close <name>` closes it.
  - `reffy campaign join <name> --orchestrator <project>` reads the orchestrator's published definition and records a `campaigns` pointer in the participant's manifest once the definition lists the project.
  - `reffy campaign message new <name>` writes `<name>-msg-<from>-to-<to>-<NNN>-<slug>.md` with the next number from the local tree and YAML frontmatter of kind `ask`, `answer`, `ack`, `correction`, or `notice`, with the references each kind needs.
  - `reffy plan create --campaign <name>` adds a `## Campaign` section to the proposal, and `reffy plan validate` checks it.
  - `reffy validate` checks campaign definitions, manifest entries, and this project's campaign messages. Repositories without campaigns and messages of campaigns the project does not belong to are unaffected.
- `reffy plan create --capability <name>` scaffolds a spec delta for each named capability (repeat the option or separate names with commas), lists them all in the proposal, and records every file in the linked artifacts' `derived_outputs`. The output labels each capability `existing` or `new`. Without the option the capability is still derived from the change ID.
- A `spirit` managed skill. It has agents read the project-written `.reffy/skills/spirit/spirit.md` before cross-project decisions and choose between acting locally, asking a dependency, referring to the orchestrator, and stopping for the human. `reffy init` creates `spirit.md` from a template when it is missing and never overwrites it, and `reffy doctor` warns while it is missing or still the template.
- `reffy campaign list` shows each campaign in the manifest with its state and this project's role, read from the local definition for campaigns the project orchestrates and from the published definition otherwise. A definition that cannot be read is reported as a warning, and the campaign is still listed.
- The campaign watcher and inbox.
  - `reffy campaign watch [<name>] --once|--loop` reads the workspace change feed once per workspace per poll and queues events in `.reffy/state/inbox.jsonl`: messages addressed to this project or to `all` (with their kind and references, and the body cached locally), definition updates, changes whose proposal names the campaign, revisions, moves, and removals of contracts this project acknowledged, and other campaign documents from watched projects. A workspace is polled at the shortest `poll_interval_minutes` of its campaigns and never more often than every five minutes; a run before then makes no request, and a failed poll doubles the wait up to four hours. `--once` exits 0 with nothing pending, 3 with pending events, 4 when the poll failed and nothing is pending, and 1 for usage or configuration errors.
  - A campaign's first watch backfills from the feed's history: unanswered messages addressed to this project by default, also broadcasts and current campaign documents with `--backfill all`, nothing with `--backfill none`. A project added to the watched set is backfilled the same way.
  - `reffy campaign inbox`, `inbox show <n|ref>`, and `inbox ack <n|ref>... --action <text>` list, read, and acknowledge events. `reffy campaign message new --replies-to` acknowledges the message it answers, a new `ack` message acknowledges the contract event for its path, and an inbound notice that withdraws an ask acknowledges that ask.
  - Two limits: the watcher sees only documents written after the workspace's change feed was deployed, and backfill covers campaign artifacts, so linked changes that already exist appear at their next revision.
  - `reffy campaign list` uses the watcher's cached definitions and makes no request for a campaign it has watched.
- A `watcher` managed skill with scheduling, exit-code, quota, and trust guidance.
- Credentials between projects are handed over by digest. The `spirit` skill makes it the default for any grant: the holder generates and keeps the credential and sends only its SHA-256 digest. The `watcher` skill says to answer any request for a credential with a digest. The `spirit.md` template's "Never does" prompt asks a project that serves an endpoint to state that no unauthenticated request reaches its application code. `reffy doctor` still warns for a `spirit.md` left as the earlier template.
- `reffy reindex` reconciles the planning outputs of active changes: after a delta folder is renamed or added by hand, the linked artifacts record the change's current `proposal.md`, `tasks.md`, `design.md`, and spec files, and drop paths that no longer exist. Archived changes and missing change directories are left for `reffy validate` to report.

### Upgrading
- Run `reffy init` in each project to refresh the `sync-remote` skill (now with a Trust section) and the `create-change` skill and the managed instructions, which now describe campaigns, and to add the `spirit` and `watcher` skills. Then write the project's `.reffy/skills/spirit/spirit.md`. If a project already has its own skill named `spirit` or `watcher`, rename it first: init will not overwrite it.

## [1.12.2] - 2026-11-25

### Fixed
- `reffy remote push --prune` excludes verified archive moves from the 5% deletion guard and still lists every planned deletion. Run `reffy init` to refresh the archive skill's fallback guidance when the guard refuses cleanup.

## [1.12.1] - 2026-11-24

### Changed
- The `archive-change` skill now covers republishing after an archive: preview with `reffy remote push --dry-run --prune`, and prune only when every path to be deleted belongs to the archived change's old location. Run `reffy init` to refresh the skill.

## [1.12.0] - 2026-11-24

### Changed
- **Breaking:** `reffy remote push` no longer deletes remote documents that are missing from the local `.reffy/` tree. It keeps them and lists them as "Kept on remote, not in this checkout", so a push from a branch that lacks another branch's plans no longer removes those plans. Push output now includes a plan (add, update, unchanged, and remote-only paths).

### Added
- `reffy remote push --dry-run` prints the push plan and changes nothing: no project registration, import, or `last_imported_at` update.
- `reffy remote push --prune` opts into deleting remote documents missing locally. A pruning push that would delete more than 5% of the project's remote documents is refused before any change and lists the affected paths; add `--force` to proceed.

### Upgrading
- Scripts that relied on `reffy remote push` to remove deleted documents from the remote must add `--prune`. Run `reffy init` in each project to refresh the `sync-remote` skill.

## [1.11.0] - 2026-10-22

### Added
- `reffy remote init --provision` sends an application descriptor (`name`, `description`, `owner`) when it creates a Paseo manager, so the application registers with the deployment's control plane with a name and owner instead of blank fields. `name` defaults to the workspace id and `description` to `--label` (or `Reffy workspace backend for <workspace-id>`); `owner` comes from `--owner`, `PASEO_APPLICATION_OWNER`, or `git config user.email`. Init output reports the stored application, and its id is saved as `application_id` in `.reffy/state/remote.json`.
- `reffy remote application get` and `reffy remote application set [--name] [--description] [--owner]` inspect and update the manager's application descriptor with `PASEO_TOKEN`.

### Upgrading
- Managers provisioned before this release have blank application descriptors. Describe them with `reffy remote application set --name <name> --description <text> --owner <owner>` from a repo linked to that manager.

## [1.10.0] - 2026-10-20

### Added
- Strict Agent Skills validation, explicit legacy header migration, and opt-in native skill export with ownership protection and recovery.
- A project changelog, CI validation, and a release preparation workflow that proposes the version bump and dated release notes in a pull request.

### Changed
- Built-in skills use standard YAML headers, preserve optional metadata, and advertise their activation conditions in descriptions.
- Skill discovery includes file locations and diagnostics; CI checks generated skills against a pinned upstream reference validator.
- GitHub release notes use the matching changelog entry.

### Upgrading
- Upgrade the CLI with `npm install -g reffy-cli@latest` (or `pnpm add -g reffy-cli@latest`), then run `reffy init` in each project to refresh built-in skills and managed guidance.
- For custom skills using legacy headers, run `reffy skill migrate`, then `reffy skill validate --standard`.
- To install or refresh native skill copies under `.agents/skills/`, run `reffy skill export --target agents` after initialization and any migration. CLI upgrades and `reffy init` do not refresh native exports automatically; locally edited or untracked destinations produce conflicts instead of being overwritten.

## [1.9.5] - 2026-10-01

### Changed
- Manager actor creation through `reffy remote init --provision` requires and sends `PASEO_PROVISIONING_TOKEN`, with actionable errors for missing or rejected provisioning credentials. Joining an existing manager does not require that credential.
