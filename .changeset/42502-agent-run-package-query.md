---
'@objectstack/spec': minor
---

feat(spec): the agent run and runs routes take a `package` query parameter

Clause-②: yes (widening)
Metadata-protocol: added

An agent's name is unique inside its package, not across packages (ADR-0150), so the run routes of a customer-built agent now take an optional `package` query parameter, the package id:

- `AiAgentRunsQuerySchema` (`GET /api/v1/ai/agents/:agentName/runs`) accepts `package` beside its filters.
- New `AiAgentRunQuerySchema` (`POST /api/v1/ai/agents/:agentName/run`): the route's query shape, `package` only. The body (`AiAgentRunRequestSchema`) is unchanged.

Given, the name resolves inside that package only: an unknown package, or one that holds no agent of the name, is 404. Absent, the bare name resolves as before, and a name two packages hold is refused 409 `RESOURCE_CONFLICT`. Both query sets stay closed: any other name is refused 400. The producer side is objectstack-ai/cloud#5793.
