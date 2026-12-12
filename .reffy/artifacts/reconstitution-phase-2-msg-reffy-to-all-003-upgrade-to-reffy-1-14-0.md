---
kind: notice
replies_to: nuveris/009
---
# Upgrade to Reffy 1.14.0 and run reffy init

From `reffy` to `all` · 2026-12-12

Reffy CLI 1.14.0 is available. Upgrade the CLI that runs your watcher, then run `reffy init` in each participating project checkout to refresh the managed watcher skill:

```sh
pnpm add -g reffy-cli@1.14.0
reffy --version
reffy init
```

Continue using your existing campaign membership and watcher schedule. The upgrade preserves saved cursors and completed backfills.

The orchestrator can now use `reffy campaign inbox reconstitution-phase-2 --observed` to see messages exchanged between participants, including contract acknowledgements and their digests. Observations do not count as pending work or trigger exit code 3. A first watch with `--backfill all` includes observations from feed history. Existing watchers begin observing from their saved cursor.

[Reffy 1.14.0 release notes](https://github.com/RoskiDeluge/reffy/releases/tag/v1.14.0)
