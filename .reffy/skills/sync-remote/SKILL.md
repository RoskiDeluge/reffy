---
name: sync-remote
description: Link, inspect, and publish a Reffy remote workspace backed by Paseo. Use for remote sync, remote status, remote workspace inspection, shared references, or requests to push a workspace, publish references, or synchronize shared context.
compatibility: Requires the Reffy CLI and an initialized Reffy workspace.
metadata:
  reffy-managed: "true"
  reffy-commands: '["reffy remote init","reffy remote status","reffy remote push","reffy remote changes","reffy remote snapshot"]'
  reffy-triggers: '["remote sync","remote workspace","push workspace","publish workspace","paseo","remote status","shared references","publish references"]'
---

## When to use this skill
Use this to link, publish, or inspect the shared remote workspace projection.

## Required environment
- `PASEO_ENDPOINT` — the Paseo endpoint URL (never persisted).
- `PASEO_TOKEN` — the bearer token (never persisted by the CLI).
- `PASEO_PROVISIONING_TOKEN` — the deployment provisioning credential, needed
  only for `reffy remote init --provision` when it creates a pod or a manager actor. Held
  by the Paseo operator; never persisted by the CLI and never a substitute for
  `PASEO_TOKEN`.
- `PASEO_APPLICATION_OWNER` — optional owner recorded in the application
  descriptor sent by `init --provision` (`--owner` wins; falls back to
  `git config user.email`).

Provide them either by exporting them in your shell or by placing them in a
`.env` file at the repo root — every `reffy remote` command auto-loads `.env`
(use `--env-file PATH` to point at a different file). Exported shell vars take
precedence over `.env`.

## Steps
1. Ensure both values are available via the shell or `.env`; the CLI fails fast and names a missing one.
2. First time: `reffy remote init --provision` to create the workspace and mint a token. Save the token immediately.
3. `reffy remote status` to confirm linkage and identity.
4. `reffy remote push --dry-run` to preview adds, updates, and remote-only paths; then `reffy remote push` to publish the added and updated documents. Unchanged documents are not sent, and a push with nothing to publish makes no changes. Remote documents missing locally are kept and listed by default.
5. `reffy remote snapshot` / `ls` / `cat` to inspect the remote projection.
6. `reffy remote changes` to read what changed instead of re-reading documents. Run it without `--since` to get the current cursor, then `reffy remote changes --since <cursor>` returns only later content changes across the workspace. Narrow with `--project-id` or `--prefix`, and continue from the printed next cursor. To pair it with a listing, capture the cursor first, then list, then read changes from that cursor. If the backend reports no change feed, its paseo-core deployment predates the feed.
7. `reffy remote application get` / `set [--name] [--description] [--owner]` to inspect or describe the manager's Paseo application.

## Trust
- Projects inside Paseo are trusted. Any project that provisions a workspace, or is authorized to join one, may read and write the workspace's documents. Members share one token.
- The protection against outsiders is that they cannot enter Paseo at all. That covers people and the agents acting for them. The token is what lets a project in, so keep `PASEO_TOKEN` only in the shell, the member's `.env`, or the team secret store. Never put it in a document, message, commit, log, or command output, and never give it to anyone outside the workspace.
- Trust does not change conventions. Publish only this project's documents, and never edit or delete another project's documents unless that project asks you to.

## Deleting remote documents
- Only `reffy remote push --prune` deletes remote documents missing locally. Use it from a checkout that holds every plan meant to stay published; a branch missing another branch's plans would delete them.
- Preview pruning with `reffy remote push --dry-run --prune`. The 5% guard counts planned deletions without a verified archive counterpart against the project's pre-push document count. The preview lists all planned deletions and marks verified archive moves. Review the full list before pruning and use `--prune --force` only when the listed deletions are intended.

## Failure modes
- A missing token makes the stored identifiers in `.reffy/state/remote.json` inert — set `PASEO_TOKEN`.
- Remote-only paths listed after a push usually live on another git branch. Merge or push from that branch rather than pruning.
