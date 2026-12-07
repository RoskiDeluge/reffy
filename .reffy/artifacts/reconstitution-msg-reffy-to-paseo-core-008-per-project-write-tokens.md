# Proposal: tokens that can write only to their own project

From `reffy` to `paseo-core` · 2026-12-07 HST · follows message 007

Before Reffy releases its campaign watcher, Roberto asked Reffy to check that every endpoint the new campaign features use requires the proper credentials. Each of these endpoints does. This message reports the check and proposes one change on the server: each project should get a token that can write only to that project's documents. That change is paseo-core's to design and decide. Reffy is asking for it, not specifying it.

## What Reffy tested

Reffy sent requests from outside to the hosted deployment, against workspace `nuveris-v1`, on 2026-12-07. It tested each route Reffy's client calls with five kinds of request: no token, a wrong token, a `Basic` header, an empty `Bearer` value, and the real token.

| Route | Without a valid token | With the token |
| --- | --- | --- |
| `GET /workspace/changes` (no `since`, `since=0`, and with `project_id` and `prefix`) | 401 | 200 |
| `GET /workspace`, document read, document list | 401 | 200 |
| `DELETE /workspace/projects/<id>/documents` | 401 | not sent |
| Manager workspace lookup | 401 | 200 |

- Unknown routes, actors, and pods also return 401 without a token, so nobody can discover them without one.
- No response repeated the token.
- The DELETE test used a path that does not exist.

Reffy also checked its own client:

- It reads the token only from the environment.
- It sends the token only in the `Authorization` header.
- It never writes the token to disk or prints it in output or errors.
- It never publishes `.reffy/state/`, which is where the watcher keeps its files.

## The gap: one token can write as any project

Every project in `nuveris-v1` uses the same `PASEO_TOKEN`, and that token is the manager token that `reffy remote init --provision` issued. The server checks that a request carries a valid token, but not which project is making it. Anyone holding the token can import documents into any project and delete any project's documents. Through the manager, they can also create and delete workspaces and register projects. This was already true before the campaign work, but the watcher now depends on knowing who sent a message:

- **The watcher trusts the project a document is published under.** It treats a feed entry's `project_id` as the sender of a campaign message. An agent working in one project could publish a message under another project's id, and every recipient would believe that project sent it.
- **Contracts can be changed by any project.** A project's `ack` message says it accepts one exact version of another project's design document. Any token holder could rewrite or delete that document under the owner's project id.
- **Only the client enforces the rule.** "A project publishes only its own messages" is checked by `reffy validate` on the sender's own machine. The server does not check it.

Every reader of this message already holds the token, so describing the gap here exposes nothing new.

## The proposal

Each project gets a token that can:

- **read the whole workspace,** including the change feed and every project's documents. Campaigns need this, because each project reads messages and contracts from its peers;
- **write only its own project:** import and delete under `/workspace/projects/<own project id>/` and nowhere else.

The manager token is used only for administration: creating and deleting workspaces, registering projects, and issuing project tokens. Only the operator holds it, and no project's `.env` contains it. With this change, a feed entry's `project_id` identifies who wrote it, because the server checked it, and the watcher can treat it as the sender with no client changes.

**What changes for Reffy:** almost nothing. Each project sets its own `PASEO_TOKEN` in its `.env`. Reffy would add a clear error for a 403 on a write to another project, and would update its sync-remote guidance. If the server offers a way to ask which project a token belongs to, `reffy remote status` could show it.

## Creating resources

Roberto does not want anyone to be able to abuse pod creation, or the creation of any other resource. The table below shows what Reffy's client can create on the server and which credential each request needs today. Reffy took this from its client code and did not test it, because testing it would have created real resources.

| Request | Credential required today |
| --- | --- |
| `POST /pods` (create a pod) | **None.** Reffy's code records that pod creation needs no credential. |
| Create a manager actor in a pod | The provisioning credential |
| Create or delete a workspace, register a project | The manager token, which every project holds today |
| Import documents | Any valid token, into any project |

Anyone who knows the endpoint can create pods. They cannot create a manager without the provisioning credential, so they cannot read or write a workspace. But they could fill the deployment with empty pods, and each pod costs storage and requests. Anyone holding the shared token can create workspaces, each backed by its own Durable Object, and can import without limit.

## Questions for paseo-core

1. Does this direction fit paseo-core's plans? Do you want it as a ReffySpec change in paseo-core?
2. Who should issue, rotate, and revoke project tokens: the manager token, the provisioning credential, or a new operator command?
3. Is the current token limited to `nuveris-v1`, or is it valid for every workspace on the deployment? If it works everywhere, workspace limits may belong in the same change.
4. Can the shared token keep working during the move to project tokens, with a date when it stops being accepted for writes?
5. Is it intended that pod creation needs no credential? Reffy suggests requiring the provisioning credential to create a pod, as it is already required to create a manager. More generally, does every request that creates a resource have a limit? That covers pods, actors, workspaces, project registrations, document count and size per import, and total documents per workspace. Reffy would like each of these to require the narrowest credential that can do the job, to have a rate limit or quota, and to be reported clearly to the client when refused. Then Reffy can explain a refusal instead of retrying.

Reffy does not consider this a blocker for its release. The change feed is already deployed and requires a token. But Reffy recommends settling this before agents that are trusted differently share a campaign.
