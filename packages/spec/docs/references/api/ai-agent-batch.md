# Ai Agent Batch schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

The batch routes of a customer-built agent (objectstack#42990): an
administrator runs the agent over records that already exist, a picked set of
up to 500, one background run for each.

| Method | Path | Request body | `data` on success |
|:--|:--|:--|:--|
| POST | `/api/v1/ai/agents/:agentName/batches/preview` | `AiAgentBatchRequestSchema` | `AiAgentBatchPreviewSchema` |
| POST | `/api/v1/ai/agents/:agentName/batches` | `AiAgentBatchRequestSchema` | `AiAgentBatchSchema` |
| GET  | `/api/v1/ai/agents/:agentName/batches` | none | `AiAgentBatchesResponseSchema` |
| GET  | `/api/v1/ai/agents/:agentName/batches/:batchId` | none | `AiAgentBatchSchema` |
| POST | `/api/v1/ai/agents/:agentName/batches/:batchId/stop` | none | `AiAgentBatchSchema` |

Each of the five also takes the query `AiAgentBatchQuerySchema`.

Like the run and background routes (`./ai-agent-run.zod.ts`,
`./ai-agent-background.zod.ts`), these describe the wire and not a protocol
this repository serves. The producer is cloud's AI service (cloud#6049, and
cloud#6146 for the `package` parameter).
Every success body is the platform envelope `{ success: true, data }`, and
each response schema here is the `data` payload. A failure body is
`{ success: false, error }` with `error` an `AiAgentBatchErrorSchema`.

The framework door answers ahead of any handler, with no `details`
(`packages/runtime` `domains/ai.ts`): 401 UNAUTHENTICATED for a caller with
no session, 501 NOT_IMPLEMENTED when the deployment serves no AI, and 503
SERVICE_UNAVAILABLE before the AI routes are published. A deployment without
background runs, or whose AI service predates these routes, answers 404
ROUTE_NOT_FOUND (the dispatcher's code). A client offers no batch on either
answer, 501 or 404 ROUTE_NOT_FOUND.

**Who may call.** An administrator of the agent's organization, on every one
of the five routes, judged by the host on every call; anyone else is refused
403 PERMISSION_DENIED.

**Which agent a name means.** An agent's name is unique inside its package,
not across packages (ADR-0150 D3/D4), so every one of the five routes takes
the run routes' optional `package`. Given, the preview, the start and the list
mean the agent that package holds: an unknown package, or one that holds no
agent of the name, is 404 RESOURCE_NOT_FOUND. The list, the read and the stop
then answer the batches started for that package's agent only, so a batch of
another package's agent is 404. Absent, the bare name resolves, and the
preview, the start and the list of a name two packages hold are refused 409
RESOURCE_CONFLICT with no `details`, so the caller retries with `package`. A
batch names its package in `packageId`.

**One batch at a time for each agent name.** The holders of one name share its
account and its switch (`./ai-agent-background.zod.ts`), and their batches do
not overlap either: a start is refused `batch_running` while a batch of the
other package's agent runs, and that batch is not in this package's list.

**A preview starts nothing.** It counts the picked records and estimates the
time, for the administrator to confirm.

**A stop is not an undo.** It keeps the records not started yet from being
run. The run in flight makes no further model call, but an answer it already
has is still written, so one more record may be written after the stop, and the
counts of a stopped batch may change that once. What was written stays written.

> **Source:** `packages/spec/src/api/ai-agent-batch.zod.ts`

## TypeScript Usage

```typescript
import { AiAgentBatchSchema, AiAgentBatchErrorSchema, AiAgentBatchErrorCodeSchema, AiAgentBatchPreviewSchema, AiAgentBatchProblemSchema, AiAgentBatchProblemReasonSchema, AiAgentBatchQuerySchema, AiAgentBatchRefusalReasonSchema, AiAgentBatchRequestSchema, AiAgentBatchStatusSchema, AiAgentBatchesResponseSchema } from '@objectstack/spec/api';
import type { AiAgentBatch, AiAgentBatchError, AiAgentBatchErrorCode, AiAgentBatchPreview, AiAgentBatchProblem, AiAgentBatchProblemReason, AiAgentBatchQuery, AiAgentBatchRefusalReason, AiAgentBatchRequest, AiAgentBatchStatus, AiAgentBatchesResponse } from '@objectstack/spec/api';

// Validate data
const result = AiAgentBatchSchema.parse(data);
```

---

## AiAgentBatch

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Batch id: the :batchId of the read and stop routes |
| **agentName** | `string` | ✅ | The agent that runs |
| **packageId** | `string` | optional | Id of the package that holds the agent the batch was started for; absent when the agent is bound to no package, and on a batch started before the host recorded it |
| **object** | `string` | ✅ | Object of the records |
| **fields** | `string[]` | ✅ | The writeBack fields the runs write |
| **status** | `Enum<'running' \| 'completed' \| 'stopped'>` | ✅ | running, completed or stopped |
| **endReason** | `string` | optional | The one cause for which the host ended a completed batch early, skipping every record left: a word of the skip reasons (not_configured, paused, no_account, budget_exhausted, agent_changed; expired when its time ran out). Absent on a batch that ran every record and on one a person stopped, which has stoppedBy. A client that does not know the word shows status alone |
| **startedBy** | `{ id: string; name?: string }` | optional | Who started the batch; absent when the host has no starter on record |
| **startedAt** | `string` | ✅ | Start time (ISO 8601) |
| **expiresAt** | `string` | ✅ | When the batch stops starting runs (ISO 8601); a record not started by then is skipped, unless an administrator stopped the batch before |
| **endedAt** | `string` | optional | End time (ISO 8601); absent while running |
| **stoppedBy** | `{ id: string; name?: string }` | optional | Who stopped the batch; absent when no one did |
| **total** | `integer` | ✅ | How many records the batch holds, each id counted once; the sum of done, failed, skipped and remaining |
| **done** | `integer` | ✅ | How many records the agent ran on with success |
| **failed** | `integer` | ✅ | How many records' runs failed |
| **skipped** | `integer` | ✅ | How many records were skipped: a check said no before the model was called, or the host ended the batch before their turn |
| **remaining** | `integer` | ✅ | How many records have no ended run, the running one among them; after a stop, the ones not started, which never will be, and the one that was running until it ends |
| **running** | `integer` | ✅ | How many of the remaining records are being run now; may stay above 0 for a moment after a stop |
| **problems** | `{ runId: string; recordId: string; status: Enum<'failed' \| 'skipped'>; reason?: Enum<'no_account' \| 'account_suspended' \| 'account_retired' \| 'agent_disabled' \| …> }[]` | optional | The records that failed or were skipped, each with its reason; never on a batch of the list |

### Nested Shape: `AiAgentBatch.startedBy`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | User id of the administrator who started it |
| **name** | `string` | optional | Display name, when the store resolved one |

### Nested Shape: `AiAgentBatch.stoppedBy`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | User id of the administrator who stopped it |
| **name** | `string` | optional | Display name, when the store resolved one |

### Nested Shape: `AiAgentBatch.problems[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **runId** | `string` | ✅ | Id of the record's run, as the runs list holds it |
| **recordId** | `string` | ✅ | The record |
| **status** | `Enum<'failed' \| 'skipped'>` | ✅ | How its run ended |
| **reason** | `Enum<'no_account' \| 'account_suspended' \| 'account_retired' \| 'agent_disabled' \| …>` | optional | Why, as one closed word a client shows in its own language; absent when the run recorded no word. The set grows with the run reasons, so a client drops a word it does not know and still shows the record |


---

## AiAgentBatchError

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'UNAUTHENTICATED' \| 'PERMISSION_DENIED' \| 'RESOURCE_NOT_FOUND' \| 'RESOURCE_CONFLICT' \| 'NOT_IMPLEMENTED' \| 'SERVICE_UNAVAILABLE'> \| Enum<'ROUTE_NOT_FOUND'>` | ✅ | Error code |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `{ reason: Enum<'not_published' \| 'no_write_back' \| 'object_mismatch' \| 'batch_running' \| …> }` | optional | Present on a refusal with a named reason |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `AiAgentBatchError.details`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **reason** | `Enum<'not_published' \| 'no_write_back' \| 'object_mismatch' \| 'batch_running' \| …>` | ✅ | The named refusal |


---

## AiAgentBatchErrorCode

### Union Options

This schema accepts one of the following structures:

#### Option 1

Allowed Values: `VALIDATION_ERROR`, `UNAUTHENTICATED`, `PERMISSION_DENIED`, `RESOURCE_NOT_FOUND`, `RESOURCE_CONFLICT`, `NOT_IMPLEMENTED`, `SERVICE_UNAVAILABLE`

---

#### Option 2

Allowed Values: `ROUTE_NOT_FOUND`

---


---

## AiAgentBatchPreview

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object of the records |
| **total** | `integer` | ✅ | How many records, each id counted once |
| **notReadable** | `integer` | ✅ | How many of the records cannot be read |
| **fields** | `string[]` | ✅ | The writeBack fields a run writes |
| **overwrites** | `integer` | ✅ | How many of the records already hold a value that would be replaced |
| **timeEstimate** | `{ minSeconds: number; maxSeconds: number; sampledRuns: integer }` | ✅ | How long the runs would take. Records run one at a time for each agent and runs started by a record save go first, so a client shows it as a lower bound |
| **averageCreditsPerRun** | `number` | optional | AI credits a past run of this agent cost on average, a measurement and not a quote; absent when the host has none |
| **expiresAfterSeconds** | `integer` | ✅ | How long after its start a batch keeps starting runs, in seconds; a record not started by then is skipped |

### Nested Shape: `AiAgentBatchPreview.timeEstimate`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **minSeconds** | `number` | ✅ | Lower end of the estimate, in seconds |
| **maxSeconds** | `number` | ✅ | Upper end of the estimate, in seconds |
| **sampledRuns** | `integer` | ✅ | How many past runs the estimate was measured on |


---

## AiAgentBatchProblem

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **runId** | `string` | ✅ | Id of the record's run, as the runs list holds it |
| **recordId** | `string` | ✅ | The record |
| **status** | `Enum<'failed' \| 'skipped'>` | ✅ | How its run ended |
| **reason** | `Enum<'no_account' \| 'account_suspended' \| 'account_retired' \| 'agent_disabled' \| 'agent_inactive' \| 'agent_changed' \| 'paused' \| 'record_not_readable' \| … +46 more>` | optional | Why, as one closed word a client shows in its own language; absent when the run recorded no word. The set grows with the run reasons, so a client drops a word it does not know and still shows the record |

### Allowed Values: `AiAgentBatchProblem.reason`

* `no_account`
* `account_suspended`
* `account_retired`
* `agent_disabled`
* `agent_inactive`
* `agent_changed`
* `paused`
* `record_not_readable`
* `condition_not_met`
* `field_locked`
* `expired`
* `same_agent`
* `chain_cap`
* `rate`
* `free_plan`
* `no_seat`
* `budget_exhausted`
* `agent_credit_limit`
* `agent_run_cap`
* `web_search_unavailable`
* `check_unavailable`
* `not_configured`
* `limit_exceeded`
* `rounds_exhausted`
* `tool_repeat`
* `no_progress`
* `output_truncated`
* `guardrail_refused`
* `credit_exhausted`
* `stopped`
* `empty_reply`
* `write_back_answer_invalid`
* `not_answered`
* `skill_unresolved`
* `allowance_uncounted`
* `model_key_invalid`
* `model_rate_limited`
* `model_payment_required`
* `model_unavailable`
* `model_failed`
* `record_changed`
* `record_gone`
* `field_read_only`
* `no_edit_permission`
* `account_no_edit_permission`
* `validation_refused`
* `write_refused`
* `account_lost`
* `account_unreadable`
* `turned_off`
* `gate_unreadable`
* `run_unrecorded`
* `interrupted_twice`
* `not_resumed`


---

## AiAgentBatchProblemReason

### Allowed Values

* `no_account`
* `account_suspended`
* `account_retired`
* `agent_disabled`
* `agent_inactive`
* `agent_changed`
* `paused`
* `record_not_readable`
* `condition_not_met`
* `field_locked`
* `expired`
* `same_agent`
* `chain_cap`
* `rate`
* `free_plan`
* `no_seat`
* `budget_exhausted`
* `agent_credit_limit`
* `agent_run_cap`
* `web_search_unavailable`
* `check_unavailable`
* `not_configured`
* `limit_exceeded`
* `rounds_exhausted`
* `tool_repeat`
* `no_progress`
* `output_truncated`
* `guardrail_refused`
* `credit_exhausted`
* `stopped`
* `empty_reply`
* `write_back_answer_invalid`
* `not_answered`
* `skill_unresolved`
* `allowance_uncounted`
* `model_key_invalid`
* `model_rate_limited`
* `model_payment_required`
* `model_unavailable`
* `model_failed`
* `record_changed`
* `record_gone`
* `field_read_only`
* `no_edit_permission`
* `account_no_edit_permission`
* `validation_refused`
* `write_refused`
* `account_lost`
* `account_unreadable`
* `turned_off`
* `gate_unreadable`
* `run_unrecorded`
* `interrupted_twice`
* `not_resumed`


---

## AiAgentBatchQuery

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **package** | `string` | optional | Id of the package that holds the agent. Given, the name resolves inside that package only, and an unknown package, or one that holds no agent of the name, is 404. Absent, the bare name resolves, and the preview, the start and the list of a name two packages hold are refused 409 RESOURCE_CONFLICT; retry with package |


---

## AiAgentBatchRefusalReason

### Allowed Values

* `not_published`
* `no_write_back`
* `object_mismatch`
* `batch_running`
* `not_configured`
* `free_plan`
* `agent_disabled`
* `agent_inactive`
* `no_account`
* `account_suspended`
* `account_retired`
* `no_seat`
* `paused`


---

## AiAgentBatchRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object the records were picked from: the object the agent's writeBack names |
| **recordIds** | `string[]` | ✅ | Ids of the records to run the agent on, 1 to 500 as sent; an id sent twice is one record |


---

## AiAgentBatchStatus

### Allowed Values

* `running`
* `completed`
* `stopped`


---

## AiAgentBatchesResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **batches** | `{ id: string; agentName: string; packageId?: string; object: string; … }[]` | ✅ | The latest batches of this agent, at most 20, without problems |

### Nested Shape: `AiAgentBatchesResponse.batches[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Batch id: the :batchId of the read and stop routes |
| **agentName** | `string` | ✅ | The agent that runs |
| **packageId** | `string` | optional | Id of the package that holds the agent the batch was started for; absent when the agent is bound to no package, and on a batch started before the host recorded it |
| **object** | `string` | ✅ | Object of the records |
| **fields** | `string[]` | ✅ | The writeBack fields the runs write |
| **status** | `Enum<'running' \| 'completed' \| 'stopped'>` | ✅ | running, completed or stopped |
| **endReason** | `string` | optional | The one cause for which the host ended a completed batch early, skipping every record left: a word of the skip reasons (not_configured, paused, no_account, budget_exhausted, agent_changed; expired when its time ran out). Absent on a batch that ran every record and on one a person stopped, which has stoppedBy. A client that does not know the word shows status alone |
| **startedBy** | `{ id: string; name?: string }` | optional | Who started the batch; absent when the host has no starter on record |
| **startedAt** | `string` | ✅ | Start time (ISO 8601) |
| **expiresAt** | `string` | ✅ | When the batch stops starting runs (ISO 8601); a record not started by then is skipped, unless an administrator stopped the batch before |
| **endedAt** | `string` | optional | End time (ISO 8601); absent while running |
| **stoppedBy** | `{ id: string; name?: string }` | optional | Who stopped the batch; absent when no one did |
| **total** | `integer` | ✅ | How many records the batch holds, each id counted once; the sum of done, failed, skipped and remaining |
| **done** | `integer` | ✅ | How many records the agent ran on with success |
| **failed** | `integer` | ✅ | How many records' runs failed |
| **skipped** | `integer` | ✅ | How many records were skipped: a check said no before the model was called, or the host ended the batch before their turn |
| **remaining** | `integer` | ✅ | How many records have no ended run, the running one among them; after a stop, the ones not started, which never will be, and the one that was running until it ends |
| **running** | `integer` | ✅ | How many of the remaining records are being run now; may stay above 0 for a moment after a stop |


---

