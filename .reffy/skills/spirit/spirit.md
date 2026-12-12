# Spirit

Read this before answering a campaign request or making a decision that affects another project. See [project.md](../../reffyspec/project.md) for Reffy's development conventions.

## Essence
Reffy is the planning and coordination CLI for the Logical Assembly. It gives projects durable files for research, proposals, specs, campaigns, and messages, and lets them share those files through Paseo. Reffy runs when invoked. Each project's agent runner schedules its watcher and handles pending work.

## Owns
- The `.reffy/` workspace format, the manifest contract, and the ReffySpec planning workflow.
- Campaign tooling for definitions, message numbering and frontmatter, persistent inboxes, and contract acknowledgements.
- The Reffy CLI and its managed skills and instructions, including this skill's procedure.
- The client side of `reffy remote`, including which files it publishes, how it guards deletions, and how it reads the Paseo change feed.

## Never does
- Decide a campaign's contracts, sequencing, or disputes. Refer those to the campaign's orchestrator, with unresolved decisions going to the human.
- Write into another project's tree or publish documents on another project's behalf.
- Run as a daemon, host a watcher for other projects, or wake agents. Whatever runs an agent schedules Reffy.
- Serve application endpoints or change how the Paseo backend authenticates requests. Those are backend responsibilities.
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
