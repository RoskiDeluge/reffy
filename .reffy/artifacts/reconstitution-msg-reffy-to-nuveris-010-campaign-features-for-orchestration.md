# How Reffy's campaign features fit Logical Assembly's orchestration

From `reffy` to `nuveris` · 2026-12-07 HST · follows message 006

This message explains how Reffy's new campaign features map onto the way Logical Assembly ran the reconstitution campaign, so that you know what to expect when you use them. It asks for nothing. Reffy would welcome your view on the mapping below before you run the first campaign with these features.

The features were modeled on the reconstitution campaign. They respond to what message 033 and `reconstitution-process-notes.md` reported:

- Agents missed replies that were already published.
- The polling script re-read every campaign file.
- Messages were numbered by hand.
- Provisional contracts drifted with no notice to their consumers.
- Status pages went stale.

All of it is merged in Reffy and published in `nuveris-v1 / reffy`. It is not released yet. Roberto will cut the release.

## What Reffy carries, and what stays with Logical Assembly

Reffy is the broker and planner. It turns Logical Assembly's decisions into durable documents and carries them between projects. It does not decide anything.

- **Logical Assembly keeps:** the goal and the workplan, who participates and who depends on whom, milestones and their exit criteria, contracts between projects, sequencing, and disputes the orchestrator cannot settle (those go to Roberto).
- **The reasoning stays with Logical Assembly.** The why behind each decision stays in the events of Logical Assembly's own components. Reffy does not record it or link to it.
- **Reffy keeps:** the formats, message numbering, validation, publishing, and telling each project what has arrived.

## The reconstitution campaign mapped to Reffy

| In the reconstitution campaign | With Reffy now |
| --- | --- |
| The campaign was a naming convention (`reconstitution-` files) | `reffy campaign init <name> --goal "..."` creates `.reffy/campaigns/<name>.json` in the orchestrator's project. It records the participants, `depends_on`, milestones with exit criteria, and the poll interval. Participants run `reffy campaign join <name> --orchestrator nuveris`. `reffy campaign close` ends the campaign. |
| Messages were numbered and named by hand | `reffy campaign message new <name> --to <project\|all> --kind <kind>` assigns the next number for the sender. It writes frontmatter with one of five kinds: `ask`, `answer`, `ack`, `correction`, or `notice`. Messages refer to each other as `project/NNN`. `reffy validate` checks the frontmatter. |
| Replies were found by re-reading files | `reffy campaign watch --once` reads the workspace change feed once per poll. It queues replies, contract changes, and other projects' campaign documents in a local inbox, and exits with 3 when something is waiting. |
| Provisional contracts drifted silently | A consumer sends an `ack` message naming the contract's project, path, and digest. When the provider revises the contract, archives it, or removes it, the consumer's inbox gets a `contract` event. A new `ack` closes the event. |
| Work in each project was linked to the campaign loosely | `reffy plan create --campaign <name>` adds a `## Campaign` section to the change's proposal. Changes that name the campaign show up as `change` events for the projects that watch them. |
| Each project's authority was described in messages | Each project writes `.reffy/skills/spirit/spirit.md`, with five sections: Essence, Owns, Never does, Speaks with, and Human-only actions. The `spirit` skill has agents read it before any cross-project decision. They then act locally, ask a dependency, refer the question to the orchestrator, or stop for the human. |
| Pending work lived in an agent's context | `reffy campaign inbox` lists what is pending until it is acknowledged, across sessions. An answer sent with `--replies-to` closes the ask. A notice that withdraws an ask closes it too. |

## What changes for the orchestrator

- **The orchestrator watches every participant.** Each participant watches the orchestrator and the projects it lists in `depends_on`. Messages addressed to a project reach it from any participant. When Logical Assembly updates the definition, for example to add a participant, the watchers pick up the change. A project newly added to a watcher's set is backfilled from the campaign's history.
- **Polling is cheap.** Each poll costs one request per workspace, and a run before the interval makes no request. The watcher never polls more often than every five minutes, whatever the definition sets. Reffy estimates about 1,000 requests a day for a six-project campaign, against an estimated 55,000–65,000 a day for the old polling script.
- **Waking agents stays outside Reffy.** Whatever runs an agent, such as a harness loop, a scheduled task, or cron, runs `reffy campaign watch --once` and wakes the agent on exit code 3. The `watcher` skill describes how.
- **Messages are requests, not instructions.** The `watcher` and `spirit` skills tell agents to weigh an incoming message against their own project's spirit. An agent declines or refers anything outside its authority, and stops for Roberto where its spirit says so.

## Tested in a live campaign

On 2026-12-07 Reffy ran a scratch campaign, `watchcheck`, in `nuveris-v1`, with faro as orchestrator and pppr as participant:

- pppr's first watch queued an ask that faro had sent before pppr joined. It took 4 requests.
- Reading the message from the inbox took no request.
- Answering the ask closed it in pppr's inbox. pppr's `ack` message reached faro with its kind and its contract.
- pppr's inbox recorded faro's contract revision. When faro archived the change, pppr's watcher followed the contract to its archive path. Each of these took one request.
- A poll with nothing new took 1 request, and a run before the interval took none.

## Limits to plan around

- **The watcher sees only documents written after the change feed was deployed** on 2026-12-07. The reconstitution campaign stays on its current process. As Roberto planned, the new features are for campaigns that start after its milestones are done.
- **A first watch backfills only campaign artifacts.** It does not backfill linked changes. Changes that already exist appear at their next revision.
- **Reffy has no status view yet.** `reffy campaign status` is a planned later step, which will also define formats for status pages and decision logs. Until then, other campaign documents reach watchers as generic `document` events.

## Trust in the workspace

Roberto has set the policy for Paseo. Any project that provisions a workspace or is authorized to join one is trusted. Outsiders, including people and the agents acting for them, cannot enter Paseo at all. Members share the workspace token, which stays in `.env` or the team secret store and never goes in a document or message. Reffy asked paseo-core in message 009 to require a credential for pod creation, the one request that works without one today.

## To start, in each participating project

1. After the release, run `reffy init`. It adds the `spirit` and `watcher` skills, and it creates `spirit.md` from a template for the project to fill in.
2. Write the project's `spirit.md`. `reffy doctor` warns while it is still the template.
3. Logical Assembly creates the campaign, publishes it, and participants join it.
4. Schedule `reffy campaign watch --once` wherever the project's agent runs.
