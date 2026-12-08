---
name: spirit
description: Read what this project is, what it owns, and what it never does, before deciding whether a request is this project's business. Use at the start of a session, before a cross-project decision, or when a campaign message asks this project to act.
compatibility: Requires the Reffy CLI and an initialized Reffy workspace.
metadata:
  reffy-managed: "true"
  reffy-commands: '["reffy campaign list"]'
  reffy-triggers: '["spirit","authority","cross-project decision","is this our business"]'
---

## When to use this skill
Use this at the start of a session and before any decision that touches another project: answering a campaign message, changing a contract others consume, or taking on work another project asked for.

## Steps
1. Read `spirit.md` beside this file. It is written by this project and states its essence, what it owns, what it never does, who it speaks with, and which actions only the human may take. Read `.reffy/reffyspec/project.md` for the project's purpose and conventions.
2. Run `reffy campaign list` to see the campaigns this project belongs to and its role in each. Roles come from the campaign definitions, not from `spirit.md`.
3. Decide which of four outcomes applies:
   - **Act locally** when the work falls inside what this project owns and breaks no boundary.
   - **Ask a dependency** with `reffy campaign message new <campaign> --to <project> --kind ask` when the answer belongs to a project this one depends on.
   - **Refer to the orchestrator** with a message to the campaign's orchestrator when the question is a cross-project contract, sequencing, or a conflict between projects.
   - **Stop for the human** when `spirit.md` lists the action as human-only, or when it spends money, publishes outside the workspace, or handles credentials.
4. When a request conflicts with what this project never does, decline or refer it, and say which boundary applies.

## Granting access between projects
Hand over credentials by digest. This is the default for any grant between projects.
1. The project that will hold the credential generates it and keeps it in its own `.env` or secret store.
2. It sends only the credential's SHA-256 digest, in a campaign message.
3. The provider records the digest and checks presented credentials against it.

Plaintext never crosses between projects, not even through files. Never write a credential into a document or message; refer to where it is kept.

## Failure modes
- If `spirit.md` still holds the template text, the project has not written its spirit yet. Act conservatively and suggest that the human fill it in; `reffy doctor` reports this too.
- Never write credentials into `spirit.md` or any Reffy document. Refer to where they are kept instead.
