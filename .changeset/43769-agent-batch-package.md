---
'@objectstack/spec': minor
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): run an agent over existing records when two packages hold its name

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — no skill teaches the batch routes; `content/docs/ai/agents.mdx` does, and it is updated here

A copied app keeps the names of its agents, so two packages hold one agent name. Studio kept "Run on existing records" off for both agents, because its calls named the agent only. Each call now names the package too, so each app's agent runs on its own records and lists its own batches.

- `@objectstack/spec/api` exports `AiAgentBatchQuerySchema` (type `AiAgentBatchQuery`), the query of the five routes under `/api/v1/ai/agents/:agentName/batches`: an optional `package`, the same parameter as the run route's, in a closed set.
- `AiAgentBatchSchema` gains an optional `packageId`, the package that holds the agent the batch was started for. It is absent when the agent is bound to no package.
- Agents of one name still take turns. When a start is refused because the other package's agent is running a batch, Studio says so, in English and Chinese.

A host that predates the parameter is unaffected by the schema. The open edition does not serve these routes.
