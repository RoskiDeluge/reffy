# Change: Skip unchanged documents on remote push

## Why
`reffy remote push` computes a plan that classifies each path as added, updated, unchanged, or remote-only, but it still sends the whole local `.reffy/` tree to the import endpoint. The Paseo backend rewrites every document it receives and counts each existing path as updated. During the reconstitution kickoff, a push whose preview showed 2 new artifacts, 1 changed manifest, and 193 unchanged documents reported `updated: 194`.

This makes import counts misleading and rewrites unchanged documents on every push. It would also cause the planned workspace change feed to report unchanged documents as new events. This is the first step in the campaign sequence described in `campaign-coordination-skills.md`.

## What Changes
- Push sends only the documents the plan classifies as added or updated, and reports how many unchanged documents it did not send.
- Every push imports with `replace_missing` disabled. A pruning push deletes each remote-only path through the existing per-path delete endpoint after the import succeeds, rather than relying on `replace_missing`, which would delete every unchanged document that was not sent.
- A push with nothing to add, update, or delete makes no registration, import, or delete request, reports that the remote already matches, and leaves `last_imported_at` unchanged.
- A path is unchanged only when both content and the reported content type match, so a change in content-type inference still reaches the remote.
- The managed `sync-remote` skill describes push as publishing changed documents rather than importing the full tree.

## Impact
- Affected specs: `remote-sync-snapshot-publication`
- Affected code: `src/cli.ts` (push flow and output), `src/remote.ts` (`computePushPlan`, a per-path delete on `PaseoWorkspaceBackendClient`), `src/skills.ts` (`sync-remote` text), `test/remote.test.ts`, `test/cli.integration.test.ts`, `CHANGELOG.md`
- Behavior: `imported` in push output now counts documents sent, not local documents. A pruning push makes one delete request per remote-only path, and the mass-deletion guard keeps that number small unless `--force` is used.

## Supersedes
None

## Reffy References
- `reconstitution-msg-reffy-to-nuveris-002-process-import-counts.md` - the kickoff push that reported 194 updates for one content change
- `campaign-coordination-skills.md` - step 1 of the campaign sequence
