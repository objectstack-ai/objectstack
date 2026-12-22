---
'@objectstack/spec': minor
---

feat(spec): the wire of an agent's batch routes, a customer agent run over up to 500 existing records

Clause-②: yes
Metadata-protocol: added

`@objectstack/spec/api` declares the five routes under `/api/v1/ai/agents/:agentName/batches` that a hosted AI service serves: preview a batch, start it, list the latest 20, read one, stop one. New exports, each a schema with its type:

- `AiAgentBatchRequestSchema`: `{ object, recordIds }`, strict, 1 to 500 ids; the body of the preview and of the start.
- `AiAgentBatchPreviewSchema`: how many records, how many cannot be read, which fields are written, how many already hold a value, the time estimate, and the average credits of a past run when the host has one.
- `AiAgentBatchSchema`, `AiAgentBatchStatusSchema`: one batch with its counts and its end, the answer of the start, the read and the stop.
- `AiAgentBatchProblemSchema`, `AiAgentBatchProblemReasonSchema`: a record that failed or was skipped, with a word of `AiAgentRunSkipReasonSchema` or `AiAgentRunFailureReasonSchema`, or `not_configured`.
- `AiAgentBatchesResponseSchema`: the list, at most 20 batches, each without `problems`.
- `AiAgentBatchErrorSchema`, `AiAgentBatchErrorCodeSchema`, `AiAgentBatchRefusalReasonSchema`: the failures; a 409 `RESOURCE_CONFLICT` names `not_published`, `no_write_back`, `object_mismatch`, `batch_running`, or a word of `AiAgentBackgroundNotRunningReasonSchema` other than `no_trigger`.

The open edition does not serve these routes; the client reads the platform's usual 501 `NOT_IMPLEMENTED` or 404 `ROUTE_NOT_FOUND` there.
