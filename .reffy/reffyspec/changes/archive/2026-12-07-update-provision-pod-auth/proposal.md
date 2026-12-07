# Change: Send the provisioning credential when creating a pod

## Why
Pod creation (`POST /pods`) is the one request on the hosted Paseo deployment that works without a credential. Under the trust policy Roberto set on 2026-12-07, projects inside Paseo are trusted and nobody outside may enter it, so this request needs a credential. paseo-core will require the deployment provisioning credential for it (Reffy message 009). Today `reffy remote init --provision` creates the pod without a credential, so provisioning would break when that requirement ships.

## What Changes
- `reffy remote init --provision` sends `Authorization: Bearer ${PASEO_PROVISIONING_TOKEN}` on `POST /pods` as well as on `POST /pods/{pod}/actors`.
- The provisioning credential is required whenever the run will create a pod or a manager actor, and it is still sent on no other request.
- A `401` or `503 provisioning_not_configured` response to `POST /pods` gets the same provisioning-specific error as manager creation, not the `PASEO_TOKEN` hint.
- The credential is checked before any request, so a missing credential never leaves a pod behind.
- The client change works with both deployments. One that still accepts pod creation without a credential ignores the header.

## Impact
- Affected specs: `remote-workspace-manager`
- Affected code: `src/remote.ts`, `src/cli.ts`
- Coordinates with: paseo-core's change requiring a credential for pod creation (requested in Reffy message 009)

## Supersedes
None

## Reffy References
- `reconstitution-msg-reffy-to-paseo-core-009-open-workspace-policy.md` - the trust policy and the request to paseo-core
