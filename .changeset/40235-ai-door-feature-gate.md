---
'@objectstack/spec': patch
'@objectstack/runtime': patch
---

feat(spec, runtime): the AI doors read the deployment feature gate an action already declares; MCP `list_actions` marks the actions a cloud-managed environment refuses

Clause-②: no
Metadata-protocol: none

Who sees it: every member of a cloud-managed environment using an MCP client.

- **Before:** `list_actions` offered the nine invitation and membership actions (the four invite entries, resend and accept invitation, remove member, leave organization, create organization) as runnable, though every call is refused on a cloud-managed environment and the console already hides them.
- **Now:** they are still listed, marked `unavailable` with `RESOURCE_CONFLICT` and a sentence naming the deployment feature that withdraws them. A self-hosted deployment lists exactly what it listed before.
- `@objectstack/spec/kernel` exports `isActionAvailable({ object, action }, features)` and `actionFeatureGates`: one pure predicate answering whether a deployment's `features` (the `/auth/config` flags, or any subset) withhold an action, read from the `PUBLIC_AUTH_FEATURES` registry the actions' `visible` predicates are held to. A flag the given `features` do not carry decides nothing. No metadata key is added.
