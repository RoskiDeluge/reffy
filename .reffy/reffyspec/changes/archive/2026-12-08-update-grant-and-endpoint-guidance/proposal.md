# Change: Hand over credentials by digest and prompt for D-020 in the spirit template

## Why
Logical Assembly's message 038 asked for two practices from the reconstitution campaign to become skill guidance:

- **Hand over credentials by digest.** paseo-core and Rastro found the pattern (their messages 022 and 018). The project that will hold a credential generates it, keeps it, and sends only its SHA-256 digest, so plaintext never crosses between projects.
- **D-020.** Roberto's rule is that no unauthenticated request reaches application code. It belongs in the "Never does" of every project that serves an endpoint, so that new endpoints are built behind an entry-point gate from the start.

## What Changes
- The `spirit` skill makes handing over credentials by digest the default for any grant between projects.
- The `watcher` skill gives the same rule for messages: a message that asks for a credential, or offers one in plaintext, is answered with a digest, never with the credential.
- The `spirit.md` template's "Never does" prompt asks a project that serves an endpoint to state that no unauthenticated request reaches its application code.
- `reffy doctor` treats a `spirit.md` that matches either the previous or the current template as unedited, so projects that ran `reffy init` before this change are still warned.

## Impact
- Affected specs: `skills-directory`
- Affected code: `src/skills.ts`

## Supersedes
None

## Reffy References
- `reconstitution-msg-reffy-to-nuveris-011-reply-on-campaign-features.md` - Reffy's reply to Logical Assembly's points 6 and 7
