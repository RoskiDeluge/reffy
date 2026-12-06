# Campaigns as Reffy's cross-project primitive

Logical Assembly's first Reffy-coordinated campaign showed that immutable messages, editable status pages, and a numbered decision log can support work across repositories. The participants had to rebuild the campaign itself out of file prefixes and conventions, and the costly part was finding out what needed attention. A project stayed blocked after its answer arrived. Logical Assembly reported that frequent full-file polling and full-tree imports used up the workspace's Durable Objects request allowance. Reffy's own kickoff push also reported 194 existing documents updated when the preview found just one content change.

The proposal is to make the campaign a first-class Reffy concept and the orchestrator's work surface. `/spirit` and `/watcher` then become skills that serve campaigns rather than standalone coordination tools.

## No existing Reffy concept can hold a campaign

- A **workspace**, such as `nuveris-v1`, is long-lived membership. It says who shares references, but it has no goal, roles, or end.
- A **change** is one project's intent at one moment. It cannot hold several projects' work, shared contracts, or a decision log.
- A **campaign** has a goal and an end, and it spans projects. It has roles (orchestrator, participants, and dependencies), milestones such as M3 and its post-M3 review, and its own records: messages, decisions, status pages, and contract acknowledgments.

This differs from pivots, which fit inside ordinary change deltas and needed no new abstraction. Nothing in Reffy can hold a campaign today, so the participants built one by hand.

## A campaign is one definition plus ordinary documents

Keep the new storage to one definition. Everything else stays an ordinary document filed under the campaign or a view derived from those documents.

- **Definition.** The orchestrator owns `.reffy/campaigns/<name>.json` and publishes it to the workspace. It holds the campaign's goal, workspace ID, orchestrator, participants and their roles, dependencies between participants, milestones, message and change prefixes, polling interval, and state (`active` or `closed`). The orchestrator is fixed when the campaign is created and cannot change later. Participants and dependencies can change while the campaign is active. Participants read the definition from the workspace instead of checking in their own copies, so membership and dependency changes reach every watcher without drift. The orchestrator's ownership of the definition matches its ownership of campaign decisions. A project can orchestrate one campaign and participate in others in the same workspace.
- **Documents.** Messages, the decision log, status pages, and contract changes stay ordinary Reffy and ReffySpec documents published under the campaign's prefixes.
- **Derived view.** A command such as `reffy campaign status` reads those documents and shows each participant's status, open asks and blockers, which contract revisions each consumer has acknowledged, recent decisions, and milestone progress. It needs no storage of its own.
- **Linked changes.** A ReffySpec change can name the campaign it serves in its proposal, so the view can show each participant's current change without a separate status field. The field is optional, because many changes and projects belong to no campaign.
- **Closing.** Closing a campaign only sets its state to `closed`. Its messages, decisions, and status pages stay in place as the campaign's record, and watchers stop polling it.

The practices from the first campaign carry over as the rules for those documents:

- Send one numbered file per message, addressed to a project or `all`. Correct a published message with a new file that names the original.
- Maintain one status page per project with adoption, role, current change, progress, next action, blockers, published and consumed contracts, and asks. Check incoming messages before relying on a blocker listed there.
- The orchestrator maintains the dated, numbered decision log and owns shared contracts, sequencing, and cross-project disputes. Each project owns its implementation. Escalate unresolved disputes and actions requiring human authority to the human. Keep credentials in the approved secret store.
- Publish shared contracts as ReffySpec changes. Consumers acknowledge the specific revision before building against it, and shared parity fixtures verify the behavior across implementations. Send a new message when a provisional contract is revised or replaced so consumers know to review it again.

## `/spirit` gives agents the project's authority boundaries

Use a managed `SKILL.md` as the entry point and keep the project-written body in a sibling file such as `.reffy/skills/spirit/project.md`. Reffy's current initializer rewrites managed `SKILL.md` bodies. A sibling file lets Reffy refresh the procedure while the project owns and versions its purpose, enduring principles, authority, boundaries, and relationships.

Load the skill when a project session starts and before making a cross-project decision. It should help the agent decide whether to act locally, consult a dependency, or refer the decision to the orchestrator or the human. The project's roles in active campaigns come from the campaign definitions rather than from the sibling file, which keeps them current. For Reffy, the starting position is that we own artifact discovery, publication, and coordination tooling. Each campaign's orchestrator owns that campaign's decisions.

## `/watcher` turns campaign activity into an inbox

A client-side `reffy remote watch` takes a campaign name, reads the definition from the workspace, and resolves the local project from its manifest. Use the definition's interval, defaulting to ten minutes, and back off after failures.

- Read the workspace change feed from the last cursor instead of listing paths and fetching files. Filter the results against the campaign definition: messages addressed to the local project or `all`, new or revised change paths from dependencies, and new revisions of the decision log and dependency status pages. Read document bodies only when handling a queued event. Until the feed exists, fall back to listing campaign paths and comparing digests of the configured mutable documents.
- Append discoveries and acknowledgments to a local `.reffy/state/inbox.jsonl`. Key records by campaign, source project, path, and, for mutable documents, digest. This lets a later edit to an acknowledged status page appear as a new event. Record an acknowledgment only after the agent handles the event, so a restart can resume pending work.
- Include a first-run policy so an agent joining late can find unanswered messages without replaying all old material by default.
- Use `--once` for a harness to schedule and `--loop` for an active session. Give `--once` distinct exit codes for pending work and polling errors. Keep pending work visible across runs until it is acknowledged. The skill tells the agent to check the inbox first, read the relevant documents, record its action, batch publications, and stop the loop when the session pauses. Waking a stopped agent depends on a harness that invokes the command and reacts to its result.

## The change feed stays in `reffy remote`

The first campaign's costs came from detecting changes rather than from storing documents, so campaigns stay on `reffy remote` rather than moving to a separate messaging service. Keeping messages beside the contracts and status pages they refer to also prevents a message from announcing a revision that readers cannot see yet. Two backend changes address the costs:

- **Skip unchanged writes.** Publication compares digests and writes nothing when content has not changed. This corrects the 194-update count and stops full-tree imports from creating false events.
- **Workspace change feed.** The workspace actor assigns a sequence number to each write that changes a document's digest. A call such as `GET …/workspace/changes?since=<seq>` returns path and digest for each change. Polling it every ten minutes costs 144 requests per project per day.

A dedicated Paseo messaging application becomes worth building if stopped agents need push wake-ups through WebSockets or webhooks, if participants without a `.reffy/` tree join campaigns, or if message volume or retention diverges from reference documents. That application could read the same feed, and agents would acknowledge inbox events the same way.

## Sequencing

1. Skipping unchanged writes, as a small change of its own.
2. The workspace change feed.
3. The campaign primitive: the definition, its lifecycle, publication to the workspace, linked changes, and `reffy campaign status`.
4. `/spirit` and `/watcher` built on the campaign and the feed.

Before planning the interfaces, review Logical Assembly's watcher script and use its campaign to estimate requests per poll and per day. Verify that duplicate polls, partial failures, and restarts preserve unread work, that handling a mutable document does not hide its next revision, and that unchanged messages are discovered only once. Path-limited publication and workspace defaults for other commands remain separate follow-ups. Message 033 asks for design now, with implementation timing guided by the campaign's post-M3 process review.

## Sources

- `nuveris-v1 / nuveris` · `.reffy/artifacts/reconstitution-msg-nuveris-to-reffy-033-practices-and-two-skills.md` and `.reffy/artifacts/reconstitution-process-notes.md`
- [Reffy skills directory](reffy-skills-directory.md) and [Reffy kickoff import counts](reconstitution-msg-reffy-to-nuveris-002-process-import-counts.md)
