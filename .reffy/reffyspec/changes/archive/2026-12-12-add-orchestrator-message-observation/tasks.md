## 1. Implementation

- [x] 1.1 Record orchestrator observations in live polling and qualifying backfill using the existing message record, revision identity, and cache.
- [x] 1.2 Exclude observations from pending work and automatic acknowledgements. Add the observed inbox view and document show and bulk acknowledgement.
- [x] 1.3 Update CLI help and the watcher skill with the backfill and request behavior.

## 2. Verification

- [x] 2.1 Test an inter-participant contract acknowledgement with its full metadata in the orchestrator's observed inbox and exit code 0 when no actionable events exist.
- [x] 2.2 Test mixed direct, broadcast, and observed messages, unchanged participant delivery, and isolation from withdrawal and acknowledgement side effects.
- [x] 2.3 Test first-watch and per-project backfill, duplicate revisions, and compatibility with existing inbox state and saved cursors.
- [x] 2.4 Count feed and document calls separately in tests. Verify the same feed calls, at most one document read per new uncached revision, and no repeat read for a cached or previously recorded revision.
- [x] 2.5 Run watcher and CLI tests, `reffy validate`, and `reffy plan validate add-orchestrator-message-observation`.
