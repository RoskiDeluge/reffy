## Context
paseo-core is asked in message 009 to require a credential for `POST /pods`. Reffy's client must send one before that requirement ships, or provisioning breaks.

## Decisions
- **Which credential.** The provisioning credential, which already gates manager creation, rather than a new one. Pod creation and manager creation happen together in one `--provision` run, and the operator who holds one holds both.
- **Send it now.** Sending the header before the server requires it is harmless, and it avoids a release whose provisioning breaks on the day paseo-core deploys.
- **When it is required.** It is required whenever the run creates a pod or a manager actor. Joining an existing manager still neither needs it nor sends it.

## Risks / Trade-offs
- If paseo-core chooses a different credential for pod creation, this change follows that choice before it is archived.
