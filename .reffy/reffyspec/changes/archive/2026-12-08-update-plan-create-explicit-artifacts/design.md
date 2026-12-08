## Context
See `plan-create-explicit-artifacts.md`. The default of linking every artifact caused a manifest rebuild on 2026-12-07.

## Decisions
- **No `--artifacts none`.** Reffy's workflow goes from artifact to plan, so a change should name at least one source. A change with no real source can start from a short artifact first. This settles the todo's first open question. If the case turns out to be common, `none` can be added later without breaking anything.
- **An empty manifest needs no option.** With no artifacts there is nothing to link by mistake, and requiring a flag would only get in the way in new repositories.
- **Enforce it in `createPlanScaffold`.** The library function refuses the implicit selection itself, so every caller gets the same rule, not only the CLI.
- **No validate warning yet.** The todo's second open question, warning when one change appears in nearly every artifact, is left out. This change stops new over-linking at the source, and the one known case has already been fixed.

## Risks / Trade-offs
- Scripts that relied on the default break. The changelog marks this as breaking, and the error tells the user exactly what to pass.
