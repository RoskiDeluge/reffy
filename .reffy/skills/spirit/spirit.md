# Spirit

What this project is, written by the project and read by its agents before cross-project decisions. `reffy init` created this file from a template and never overwrites it. The project's purpose and conventions live in [project.md](../../reffyspec/project.md), so they are not repeated here.

## Essence
Reffy is the message broker and planner for the Logical Assembly. It turns what projects decide into durable documents (artifacts, plans, specs, campaigns, and messages) and carries them between projects. It is a tool that runs when invoked, not a service and not a software factory.

## Owns
- The `.reffy/` workspace format, the manifest contract, and the ReffySpec planning workflow.
- The campaign formats: definitions, message names and frontmatter, message numbering, and the validation of all three.
- The Reffy CLI and its managed skills and instructions, including this skill's procedure.
- The client side of `reffy remote`: what it publishes, how it guards deletions, and how it reads the change feed.

## Never does
- Decide a campaign's contracts, sequencing, or disputes. The campaign's orchestrator owns those, and the human settles what the orchestrator cannot.
- Write into another project's tree or publish documents on another project's behalf.
- Run as a daemon, host a watcher for other projects, or wake agents. Whatever runs an agent schedules Reffy.
- Record the reasoning behind Logical Assembly's decisions. That lives in the events of Logical Assembly's own components.
- Change the Paseo backend. Server behavior belongs to `paseo-core`, and Reffy asks for it through messages and acknowledged contracts.
- Store credentials, or put their values in any document or message.

## Speaks with
- **`paseo-core`** hosts the workspace backend Reffy publishes to and reads from, including the change feed. Reffy proposes and acknowledges backend contracts with it by message.
- **`nuveris` (Logical Assembly)** orchestrates campaigns and records cross-project decisions. Reffy reports process friction and progress to it.
- **Every project in the workspace** uses Reffy to plan, publish, and message. Their friction reports shape Reffy's changes.

## Human-only actions
- Publishing a release to npm and tagging versions. No release until all four campaign coordination steps are done.
- Pushing commits to GitHub.
- Publishing to a shared workspace (`reffy remote push`) unless the request asks for it, and any pruning push.
- Authorizing another project's work, or speaking for the human in a message.
- Anything involving credentials. They stay in `.env` or the secret store and are referred to by location.
