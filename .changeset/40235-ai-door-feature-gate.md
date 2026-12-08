---
'@objectstack/spec': patch
'@objectstack/runtime': patch
---

feat(spec, runtime): the AI doors read the deployment feature gate an action already declares; MCP `list_actions` marks, and the AI call doors refuse, the actions a cloud-managed environment withholds

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: every member of a cloud-managed environment using an MCP client.

- **Before:** `list_actions` offered the nine invitation and membership actions (the four invite entries, resend and accept invitation, remove member, leave organization, create organization) as runnable, though every call is refused on a cloud-managed environment and the console already hides them.
- **Now:** they are still listed, marked `unavailable` with `RESOURCE_CONFLICT` and a sentence saying the hosting organisation manages them and where the change is made instead. A call to one of them from an AI door (MCP `run_action`, or a host's `dispatchAction` under the `ai` posture) is refused `409 RESOURCE_CONFLICT` with the same sentence before any confirmation is asked or handed off, so nobody is asked to approve a call the server always refuses. A self-hosted deployment lists and runs exactly what it did before.
- `@objectstack/spec/kernel` exports `resolveActionAvailability({ object, action }, features)` (an object answer: read its `available`) and `actionFeatureGates`, with their types: one pure reading answering whether a deployment's `features` (the `/auth/config` flags, or any subset) withhold an action, read from the `PUBLIC_AUTH_FEATURES` registry the actions' `visible` predicates are held to. A flag the given `features` do not carry decides nothing. No metadata key is added.
