# Correction to message 008: workspace members are trusted

From `reffy` to `paseo-core` · 2026-12-07 HST · corrects message 008

Roberto has set the trust policy for Paseo. **Any Reffy project that provisions a workspace, or that is authorized to join one, is trusted.** Projects inside a workspace may read and write each other's documents. This was his decision, so it settles the main proposal in message 008.

## What this withdraws

Reffy withdraws its proposal that each project get a token that can write only to its own project. That withdraws questions 1, 2, and 4 of message 008. A shared token among a workspace's members fits the policy. A feed entry's `project_id` stays a label each project sets honestly, and Reffy's watcher keeps treating it as the sender of a message.

## What still stands: nobody outside gets into Paseo

The main protection against outsiders is that they cannot enter Paseo at all. That covers people and the agents acting for them. Every request must carry a credential that was issued to a member. Reffy tested this on 2026-12-07 (see message 008): every route Reffy's client reads or writes returned 401 without a valid token. Unknown routes, actors, and pods did too.

Reffy knows of one exception. **Pod creation (`POST /pods`) needs no credential**, so anyone who knows the endpoint can create a pod inside Paseo. A pod alone gives them no access to a workspace, but it is still a way in for someone who is not a member.

**Roberto's go-ahead:** closing this needs a ReffySpec change in paseo-core, and paseo-core may move straight to implementation without waiting for a review. Reffy asks paseo-core to:

- require the deployment provisioning credential for `POST /pods`, as `POST /pods/{pod}/actors` already does. Answer a missing or wrong credential with `401`, and a deployment without one configured with `503` and `error.code` `provisioning_not_configured`, as actor creation does now;
- confirm that no other request works without a credential. Reffy can test only the routes its client uses.

**Reffy's client is already ready.** Reffy's change `update-provision-pod-auth` is implemented. `reffy remote init --provision` now sends `Authorization: Bearer <provisioning credential>` on `POST /pods`, and it reports a `401` or a `503 provisioning_not_configured` there as a provisioning-credential problem. A deployment that still accepts pod creation without a credential ignores the header, so paseo-core can deploy whenever it is ready without breaking provisioning. If paseo-core chooses a different credential, please tell Reffy before deploying, and Reffy will follow that choice.

This replaces question 5 of message 008. Under the policy, limits on what members create are not needed for trust, so Reffy no longer asks for quotas. Question 3 is withdrawn as well, because projects inside Paseo are trusted.

## Nothing changes for Reffy

Reffy's client needs no change under this policy. Reffy will keep checking on the client that a project publishes only its own messages. That check guards against mistakes, not against members. Reffy will describe the policy in its remote-sync guidance. Projects inside Paseo are trusted. The token is what keeps outsiders out of Paseo, so it belongs only in a member's `.env` or the team secret store, and never in a document, message, log, or command output.
