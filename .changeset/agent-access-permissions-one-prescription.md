---
"@objectstack/lint": patch
"@objectstack/cloud-connection": patch
"@objectstack/platform-objects": patch
"@object-ui/app-shell": patch
---

fix: the retired agent `access` and `permissions` keys have one prescription, the agent schema's own

Clause-②: no

Metadata-protocol: none

`agent.access` and `agent.permissions` are retired from the agent (`@objectstack/spec`). What follows from that outside the spec:

- **`@objectstack/lint`.** `agent-authoring-withdrawn` no longer reports `access` or `permissions` on a package's agent, and `customerAgentBoundViolations` no longer returns them. The agent parse refuses both keys before the rule reads the agent, with the retirement's own message, so the rule's second refusal of the same keys is gone. Its other bounds are unchanged: no platform agent name, no `surface: 'build'`, and only `ask`-surface skills that exist. `os explain agent-authoring-withdrawn` says so.
- **`@objectstack/cloud-connection`.** The install-local door (`POST /api/v1/marketplace/install-local`, managed and unmanaged) judges a package's agents on the body converted forward, the body that registers. A package built before the keys were retired (its `engines.protocol` floor below 19.1.0) whose agent carries `access` or `permissions` installs with both keys deleted; in 19.0.0 it installed with both keys kept on the agent. Two shapes are refused at such a floor instead: an agent inside a composed artifact's `packages[]` entry (that entry is read as posted, before any conversion, and refused `422 INVALID_ARTIFACT_PACKAGE_ENTRY`), and an agent under a body's `plugins[].agents` (the conversion does not reach `plugins[]`, so it is refused like the next case). An agent that still carries one after the conversion (a floor of 19.1.0 or later, or no declared range) is refused, `422 VALIDATION_ERROR`, one row per key in `details.refusals` with the retirement's own message and no rule; nothing is installed or written. Fix: delete the keys from the agent and rebuild the package.
- **`@objectstack/platform-objects`.** The title of the agent form's safeguards section reads "Safety" ("Safeguards and content policies the agent applies on every run.") instead of "Access & Security", in English and in each of the ten translated locales.
- **Studio.** The agent preview no longer shows a `permissions` list in its side rail.
