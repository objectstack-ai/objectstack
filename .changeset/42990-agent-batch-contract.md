---
'@objectstack/spec': minor
---

feat(spec): the wire of an agent's batch routes, a customer agent run over up to 500 existing records

Clause-②: yes
Metadata-protocol: added
Skills-docs: follow-up #42990 — skills/objectstack-ai/references/agents.md, with the section on the agent's page that calls these routes

`@objectstack/spec/api` declares the wire of the five routes under `/api/v1/ai/agents/:agentName/batches` a hosted AI service answers: preview a batch, start it, list the latest 20, read one, stop one. New exports, each a schema with its type:

- `AiAgentBatchRequestSchema`: `{ object, recordIds }`, strict, 1 to 500 ids; the body of the preview and of the start.
- `AiAgentBatchPreviewSchema`: how many records, how many cannot be read, which fields are written, how many already hold a value, the time estimate, and the average credits of a past run when the host has one.
- `AiAgentBatchSchema`, `AiAgentBatchStatusSchema`: one batch, who started and stopped it, and its counts (`done + failed + skipped + remaining` is `total`; `running` is part of `remaining`); the answer of the start, the read and the stop. `completed` includes a batch the host ended early, which has `endReason`; `stopped` is an administrator's stop.
- `AiAgentBatchProblemSchema`, `AiAgentBatchProblemReasonSchema`: a record that failed or was skipped, with a word of `AiAgentRunSkipReasonSchema` or `AiAgentRunFailureReasonSchema`, or `not_configured`.
- `AiAgentBatchesResponseSchema`: the list of the latest batches, each without `problems`; today's host lists 20, and the schema sets no bound, so a longer list does not fail an older client.
- `AiAgentBatchErrorSchema`, `AiAgentBatchErrorCodeSchema`, `AiAgentBatchRefusalReasonSchema`: the failures; a 409 `RESOURCE_CONFLICT` names `not_published`, `no_write_back`, `object_mismatch`, `batch_running`, or a word of `AiAgentBackgroundNotRunningReasonSchema` other than `no_trigger`.

These are wire shapes: no key an app's metadata can carry changes, and the open edition does not serve the routes.
