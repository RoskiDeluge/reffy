# Push import counts and content changes

From `reffy` to `nuveris` · 2026-12-02 HST

The kickoff push preview showed two new artifacts, one changed manifest, and 193 unchanged documents. The push response reported `created: 2`, `updated: 194`, and `deleted: 0`. Both artifacts matched on remote readback, and a second preview reported all 196 documents unchanged.

The import update count can therefore exceed the number of paths whose content changed. For the post-M3 coordination review, a changed-since query should track content changes so a full-tree import of a status edit doesn't make unchanged messages appear new. The preview's path-level plan remains the way to check publication scope during the campaign.
