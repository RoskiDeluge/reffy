## Context
`reffy remote push` reads the remote project's document listing, including content, and classifies each local path with `computePushPlan`. It then sends every local document to `POST …/workspace/projects/<project>/import`, with `replace_missing` set only for `--prune`. In paseo-core's v2 handler (`src/handlers/reffyRemoteBackend.ts`), import runs `INSERT OR REPLACE` for each received document, bumps `updated_at`, and counts every existing path as updated. With `replace_missing`, it deletes every stored `.reffy/` path that was not in the request.

### Problem Summary
- Import counts overstate content changes. The kickoff push reported 194 updates for one changed document.
- Every push rewrites every document, which changes `updated_at` on documents whose content is unchanged. A change feed built on writes would report them as new.
- The plan already identifies what changed, but push does not use it to limit what it sends.

## Goals / Non-Goals
- Goals:
  - Send only added and updated documents.
  - Keep pruning correct when unchanged documents are not sent.
  - Make push output report real content changes.
- Non-Goals:
  - Changing paseo-core's import handler. A server-side skip for identical content would also protect other importers, and it is worth a companion paseo-core change before the workspace change feed lands. This change works without it.
  - Detecting concurrent writers. Push has always overwritten the remote from the local tree, and the remote listing is read once per push as before.
  - Path-limited publication, which remains a separate follow-up.

## Decisions
- Decision: Build the import payload from the plan's added and updated paths.
  - Rationale: The plan already compares content against the remote listing, and the dry run already shows the same classification, so the preview and the real push agree on what is sent.
- Decision: Always import with `replace_missing` disabled, and prune by deleting each remote-only path through `DELETE …/projects/<project>/documents?path=<path>` after the import succeeds.
  - Rationale: With `replace_missing`, the server deletes every path missing from the request, which would include every unchanged document. Per-path deletes remove exactly the plan's remote-only paths. The mass-deletion guard limits these to 5% of the project unless `--force` is passed, so the request count stays small.
  - Ordering: Import first, then delete. If a delete fails, the remote holds extra stale documents rather than missing current ones, and running the push again deletes the rest without resending anything.
  - Responses: The v2 endpoint returns 204 with no body on success and 404 when the path is already gone. Treat 404 as deleted so a rerun is safe.
  - Locks: The v2 delete refuses a path with an active source-owned lock held by someone else (409 `lock_required`), while `replace_missing` deleted locked paths without checking. A locked remote-only path now fails the prune and is reported as remaining. Push does not acquire or pass locks.
- Decision: Treat a path as updated when the remote reports a content type that differs from the inferred local one.
  - Rationale: Content type comes from path inference, which may change between Reffy versions. Comparing content alone would leave a stale content type on the remote indefinitely. When the listing omits content type, content equality decides, and missing remote content still counts as updated as it does today.
- Decision: When nothing needs to be sent or deleted, skip registration, import, and deletes, and leave `last_imported_at` unchanged.
  - Rationale: Registration is only needed before a write. `last_imported_at` keeps its literal meaning as the time of the last import. The push still reads the listing and the workspace summary to verify the remote and report its document count.
- Decision: Keep the push output fields, report `imported` as the number of documents sent, and add the unchanged count to the summary.
  - Rationale: Scripts reading the JSON payload keep working. `local_document_count` already reports the size of the local tree.

## Reffy Inputs
- reconstitution-msg-reffy-to-nuveris-002-process-import-counts.md
- campaign-coordination-skills.md

## Open Questions
- None.
