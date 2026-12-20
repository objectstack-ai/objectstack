---
'@objectstack/spec': patch
---

feat(spec): declare the response of the agent web-search availability read

Clause-②: yes
Metadata-protocol: none

Cloud's AI service already serves `GET /api/v1/ai/agents/:agentName/web-search`, which tells the Studio agent test panel, before a run, whether a run of the agent can search the web in this environment and why not. The spec now declares its `data` payload, so a client reads it through the contract instead of a hand-kept copy:

- **`AiAgentWebSearchAvailabilitySchema`** (`@objectstack/spec/api`): `{ asks, available: true }`, or `{ asks, available: false, cause, message }`. `asks` is whether the agent's published definition sets `webSearch`; `available` is this environment's answer for the model a run would use, whether or not the agent asks.
- **`AiAgentWebSearchUnavailableCauseSchema`**: the closed set of causes, `setting_off` (the Setup switch is off), `setting_unreadable` (the switch could not be read, so the host fails closed) and `provider_unsupported` (the model's provider has no web search here). A cause outside the set fails the parse.
- Types `AiAgentWebSearchAvailability` and `AiAgentWebSearchUnavailableCause`.

Additive: nothing an author can write changes, and no existing export changes shape. The open edition does not serve the route; a client reads its 501 or 404 answer as AI not configured, as it does for the run routes.
