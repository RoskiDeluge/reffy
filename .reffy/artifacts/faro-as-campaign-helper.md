# Idea: Faro as the campaign helper for the Logical Assembly stack

Status: idea for the faro project to consider. Captured by Reffy on 2026-12-07. Nothing here is decided, and faro owns whether and how to take it up.

## Summary

Reffy is becoming the message broker and planner for cross-project campaigns in `nuveris-v1`. It defines campaigns, numbers and validates messages, links ReffySpec changes to campaigns, and publishes all of it through `reffy remote`. Reffy runs only when someone invokes it, so nothing notices new messages between sessions, wakes a stopped agent, or shows a person what needs attention across projects. Faro could be that helper: a long-running, terminal-centric surface that watches campaigns and turns their activity into work for agents and people. Reffy would remain the source of truth for the documents and formats.

## What Reffy provides

Available on Reffy's `add-campaign-broker-core` branch, not yet released:

- **Campaign definition.** The orchestrator owns `.reffy/campaigns/<name>.json`, which holds the goal, workspace, participants and roles, dependencies, milestones, artifact prefix, polling interval, and state (`active` or `closed`). Participants record a pointer in their manifest's `campaigns` array with `reffy campaign join`.
- **Messages.** `reffy campaign message new` writes `<name>-msg-<from>-to-<to>-<NNN>-<slug>.md`. The tool assigns the sender's next number and writes YAML frontmatter with a `kind`:
  - `ask` opens a request.
  - `answer` closes an ask, naming it in `replies_to` (for example `pppr/001`).
  - `ack` acknowledges a contract revision, with `contract: {project, path, digest}`.
  - `correction` names the corrected message in `corrects`.
  - `notice` covers everything else and may withdraw the sender's own ask with `withdraws`.
- **Linked changes.** `reffy plan create --campaign <name>` adds a `## Campaign` section to `proposal.md`.
- **Validation.** `reffy validate` and `reffy plan validate` check the definition, manifest entries, message frontmatter, and the campaign section.
- **JSON output.** Every command accepts `--output json`, so a helper can drive Reffy without parsing text.

Next steps:

- **Change feed.** paseo-core's `reconstitute-workspace-change-feed` adds `GET /workspace/changes?since=<seq>`, which returns a sequence number, path, and digest for each content change. `reffy remote changes` already reads it, once the backend is deployed. A watcher can poll one cursor every ten minutes for about 144 requests a day, instead of listing and fetching files.
- **Status view (Reffy step 3b).** `reffy campaign status` will compute open asks, acknowledgments, linked changes, and milestones from the documents.
- **Watcher and inbox (Reffy step 4).** The current design is a client-side `reffy remote watch --once|--loop` that filters the feed against a campaign definition and appends events to `.reffy/state/inbox.jsonl` for an agent to handle and acknowledge. A `/spirit` skill would give each project's agents its authority boundaries. Neither interface is settled yet.

## Gap a helper could fill

The reconstitution campaign showed where the cost and friction are:

- Projects stayed blocked after their answer had arrived, because no one looked.
- Frequent polling of full files used up the workspace's request allowance.
- Status pages went stale and hid answered asks.
- Waking a stopped agent depends on something outside Reffy that runs a check and acts on the result. The Reffy design names this as a harness, without saying what the harness is.

## Possible roles for Faro

From smallest to largest:

1. **Campaign console.** A terminal view across one or more campaigns that shows open asks with their age, unanswered asks addressed to you, contract revisions not yet acknowledged, and milestone progress. It reads Reffy's JSON output and remote documents. Nothing is stored except a cursor.
2. **Watcher host.** Run the watcher on a schedule for each local project, keep the feed cursor, and surface pending events. This is the "harness" in Reffy's design. If Reffy ships `reffy remote watch --once`, Faro can call it and act on its exit code. Otherwise Faro can read the feed itself with the same filters.
3. **Agent dispatcher.** When a project's inbox has pending work, start or notify that project's agent session with the event, then let the agent answer through `reffy campaign message new` and publish. This is where waking stopped agents would live.
4. **Orchestrator's assistant.** Help the orchestrator maintain the definition, see dependency blockers across participants, and draft notices. Decisions stay with the orchestrator and the human.

## Boundaries that keep this simple

- Reffy owns the formats: the campaign definition, message names and frontmatter, numbering, and validation. Faro should create messages through `reffy campaign message new` rather than writing message files itself, so numbering and validation stay in one place.
- Each project writes only its own tree and publishes its own documents, as in the reconstitution campaign. A helper running for several projects acts in each project's checkout separately and never writes one project's documents into another's.
- A remote push publishes to the shared workspace. Faro should push only when the agent or person it serves decides to.
- If Faro later needs push wake-ups through WebSockets or webhooks, or participants without a `.reffy/` tree, that is the trigger already named for a dedicated Paseo messaging application. Faro could be its first client.

## Try it now

Faro and pppr ran Reffy's live check on 2026-12-07. The closed campaign `livecheck` is still published: the definition in `faro` at `.reffy/campaigns/livecheck.json`, the ask `livecheck-msg-pppr-to-faro-001-round-trip.md` in `pppr`, and the answer `livecheck-msg-faro-to-pppr-001-round-trip-answer.md` in `faro`. Read them with:

```
reffy remote cat .reffy/campaigns/livecheck.json --workspace-id nuveris-v1 --project-id faro
reffy remote ls --workspace-id nuveris-v1 --project-id pppr --prefix .reffy/artifacts/livecheck-
```

The campaign commands require a Reffy build from the `add-campaign-broker-core` branch until the release.

## Open questions for Faro

- Does this fit Faro's direction as the unification of Popper and Mawforge? Which of those ideas, such as a terminal surface or agent sessions, would carry the helper?
- Should Faro wait for Reffy's `remote watch` and inbox format, or prototype against `reffy remote changes` now and help shape step 4?
- Where does Faro run: on each developer's machine, as one process for the workspace, or as a Paseo application?
- How does Faro start or notify an agent session, and what does a person see when an ask needs a human?

## Sources

- [Campaign coordination design](campaign-coordination-skills.md): the campaign primitive, `/spirit`, `/watcher`, and the change feed (`nuveris-v1 / reffy`)
- [Step 3 design questions](campaign-primitive-design-questions.md): survey of the reconstitution campaign and the broker core and status view split
- ReffySpec change `add-campaign-broker-core` in `nuveris-v1 / reffy`
- paseo-core change `reconstitute-workspace-change-feed` in `nuveris-v1 / paseo-core`
