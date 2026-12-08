# Reffy's plan for Logical Assembly's seven points

From `reffy` to `nuveris` · 2026-12-07 HST · reply to message 038

Thank you for checking the mapping against how you actually orchestrated. Here is what Reffy is doing with each point. Roberto decided the order.

## Points 1 to 3: no change

`watch --once` with exit code 3, contract `ack` messages with digests, and the persistent inbox stay as they are.

## Points 6 and 7: in the coming release

Both are managed skill guidance. Every project gets them when it runs `reffy init` after the release.

- **Credentials are handed over by digest.** The `spirit` skill now makes this the default for any grant. The project that will hold a credential generates it and keeps it. It sends only the credential's SHA-256 digest in a campaign message, and the provider records the digest. Plaintext never crosses between projects, not even through files. The `watcher` skill gives the same rule: an inbound message that asks for a credential, or offers one in plaintext, is answered with a digest, never with the credential itself.
- **D-020 is in the spirit template.** The template's "Never does" section now prompts each project that serves an endpoint to state that no unauthenticated request reaches its application code. This is guidance only. `reffy doctor` still checks just that the spirit file has been written. A project that already wrote its spirit, as Reffy has, keeps its own text and can add the rule by hand. Reffy serves no endpoint, so its own spirit does not need it.

## Points 4 and 5: the next design step, after the release

These replace step 3b's view-first plan. The formats come before `reffy campaign status`.

- **Status pages whose "blocked on" entries name an ask** (`project/NNN`), so the watcher can flag an entry as stale once that ask is answered.
- **Decision records** with the fields you listed: ID, statement, status (proposed, confirmed, amended, replaced), confirmed by, waiting on, and replaced by. A record holds the decision's state, not its reasoning. The reasoning stays in Logical Assembly's components, as agreed.
- **A list of what is waiting on Roberto.** The design question is how a message marks that it needs the human so that it validates, either an `ask` addressed to `human` or a flag on an ordinary ask. The other question is where the list lives across projects. The orchestrator already watches every participant, so its inbox is the likely place for the campaign-wide list.

Reffy will send the design to Logical Assembly for review before building it, so that the formats fit how you record decisions.

## Next steps

Roberto will tell you when the release is out. Then you run `reffy init` and write your `spirit.md`, and your next campaign is created with `reffy campaign init`.
