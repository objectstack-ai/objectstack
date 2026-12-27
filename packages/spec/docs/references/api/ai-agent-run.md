# Ai Agent Run schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

The run routes of a customer-built agent (ADR-0164 D4 and D6, card #40905):
an administrator runs the agent on one record from the test panel on the
agent's page in Studio, and reads the agent's past runs beside it.

| Method | Path | Request | `data` on success |
|:--|:--|:--|:--|
| POST | `/api/v1/ai/agents/:agentName/run`  | [`AiAgentRunResponseSchema](AiAgentRunQuerySchema` (query), `AiAgentRunRequestSchema` (body)) |
| GET  | `/api/v1/ai/agents/:agentName/runs` | [`AiAgentRunsResponseSchema](AiAgentRunsQuerySchema` (query)) |
| GET  | `/api/v1/ai/agents/:agentName/web-search` | none | `AiAgentWebSearchAvailabilitySchema` |

Like the other `/api/v1/ai/**` shapes, these describe the wire and not a
protocol this repository serves. The producer is cloud's AI service
(cloud#5687 for the run, cloud#5688 for the write-back and the run store).
Every success body is the platform envelope `{ success: true, data }`, and
each response schema here is the `data` payload. A failure body is
`{ success: false, error }` with `error` an `AiAgentRunErrorSchema`, or,
on a host that meters AI by a weekly allowance, its allowance refusal
(`makeAiAgentRunErrorSchema`: 429, the host's registered code).

The framework door answers ahead of any handler, with no `details`
(`packages/runtime` `domains/ai.ts`): 401 UNAUTHENTICATED for a caller with
no session, 501 NOT_IMPLEMENTED when the deployment serves no AI (the open
edition's default; the test panel says so in words, ADR-0078), and 503
SERVICE_UNAVAILABLE before the AI routes are published. A deployment whose
AI service predates these routes answers 404 ROUTE_NOT_FOUND (the
dispatcher's code), which the panel reads the same way as 501.

**Who may call.** All three routes are for the people who may author the agent
(ADR-0164 D3: the `manage_metadata` capability). Anyone else is refused 403
PERMISSION_DENIED. A run acts as the person who called it (ADR-0164 D5): their
grants decide every read and the write, and the agent holds none of its own.

**One answer for every run that started.** A run that reached the model is
answered 200 with its record, `AiAgentRunSchema`, whether it succeeded
or failed; a refused write is a failed run (ADR-0164 D6). A request refused
before the model was called is answered with an error, and with a named
reason where `AiAgentRunRefusalReasonSchema` names one; it costs nothing.

**Which agent a name means.** An agent's name is unique inside its package,
not across packages (ADR-0150 D3/D4), so the run and runs routes take an
optional `package` query parameter, the package id, as the other ADR-0150
doors do (`agent/:name?package=PKG` on the activation door). Given, the
name resolves inside that package only: an unknown package, or a package
that holds no agent of the name, is 404. Absent, the bare name resolves as
before, and a name two packages hold is refused 409, so the caller retries
with `package` (objectstack#42502; the producer side is cloud#5793).

> **Source:** `packages/spec/src/api/ai-agent-run.zod.ts`

## TypeScript Usage

```typescript
import { AiAgentRunSchema, AiAgentRunAllowanceDetailsSchema, AiAgentRunErrorSchema, AiAgentRunErrorCodeSchema, AiAgentRunFailureReasonSchema, AiAgentRunFieldValueSchema, AiAgentRunQuerySchema, AiAgentRunRefusalReasonSchema, AiAgentRunRequestSchema, AiAgentRunResponseSchema, AiAgentRunSkipReasonSchema, AiAgentRunStatusSchema, AiAgentRunTriggerSchema, AiAgentRunVersionSchema, AiAgentRunWriteOutcomeSchema, AiAgentRunsQuerySchema, AiAgentRunsResponseSchema, AiAgentRunsTriggerFilterSchema, AiAgentWebSearchAvailabilitySchema, AiAgentWebSearchUnavailableCauseSchema } from '@objectstack/spec/api';
import type { AiAgentRun, AiAgentRunAllowanceDetails, AiAgentRunError, AiAgentRunErrorCode, AiAgentRunFailureReason, AiAgentRunFieldValue, AiAgentRunQuery, AiAgentRunRefusalReason, AiAgentRunRequest, AiAgentRunResponse, AiAgentRunSkipReason, AiAgentRunStatus, AiAgentRunTrigger, AiAgentRunVersion, AiAgentRunWriteOutcome, AiAgentRunsQuery, AiAgentRunsResponse, AiAgentRunsTriggerFilter, AiAgentWebSearchAvailability, AiAgentWebSearchUnavailableCause } from '@objectstack/spec/api';

// Validate data
const result = AiAgentRunSchema.parse(data);
```

---

## AiAgentRun

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Run id: the performedBy.runId its write carries |
| **agentName** | `string` | ✅ | The agent that ran |
| **version** | `Enum<'published' \| 'draft'>` | ✅ | Which definition ran: the published one, or the saved draft |
| **definitionVersion** | `string` | optional | Which published definition ran, as the history of the agent numbers it; absent for a draft run |
| **object** | `string` | ✅ | Object of the record the run was given (the writeBack object at run time) |
| **recordId** | `string` | ✅ | The record the run was given |
| **field** | `string` | ✅ | The writeBack field at run time: where a write goes, or went; the first of fields when the target names several. Every run has one: an agent that declares no writeBack is refused before it runs (agent_has_no_write_back) |
| **fields** | `string[]` | optional | Every writeBack field at run time, in the order the definition names them (agentWriteBackTargets); field is the first. Absent on a run recorded before several fields, and on a producer that does not stamp it: read it as [field] then |
| **trigger** | `Enum<'test_panel' \| 'record_create' \| 'record_update' \| 'batch'>` | optional | What started the run: test_panel (a person, from the test panel), record_create or record_update (the agent's trigger, in the background), batch (an administrator over existing records, in the background). Absent reads as test_panel: a producer that predates background runs records no other kind |
| **startedBy** | `{ id: string; name?: string }` | optional | Who ran it. Absent until the account was entered: a queued run (listed as running), and a run skipped before the entrance (no_account among them) |
| **startedAt** | `string` | ✅ | Start time (ISO 8601) |
| **endedAt** | `string` | optional | End time (ISO 8601); absent while running |
| **durationMs** | `integer` | optional | Wall time of the run in milliseconds |
| **status** | `Enum<'running' \| 'succeeded' \| 'failed' \| 'skipped'>` | ✅ | running: not ended yet (a list read while it runs); succeeded: the model answered and, unless preview only, the reply was written; failed: the model call or the write failed, see error; skipped: a background run a check stopped before the model was called, see skipReason |
| **dryRun** | `boolean` | ✅ | Whether the run was preview only |
| **writeBack** | `Enum<'written' \| 'preview' \| 'refused' \| 'none'>` | ✅ | What the run did to the record |
| **error** | `{ code: string; message: string; reason?: Enum<'limit_exceeded' \| 'rounds_exhausted' \| 'tool_repeat' \| 'no_progress' \| …> }` | optional | Present when status is failed |
| **skipReason** | `Enum<'no_account' \| 'account_suspended' \| 'account_retired' \| 'agent_disabled' \| 'agent_inactive' \| 'agent_changed' \| 'paused' \| 'record_not_readable' \| … +14 more>` | optional | Why the run was skipped; present when status is skipped |
| **chainRootRunId** | `string` | optional | Id of the first run of the agent chain this run belongs to (ADR-0165 D6); its own id on a run that started a chain. Absent on a run recorded before chains, and on a test-panel run whose producer does not stamp one |
| **webSearches** | `integer` | optional | How many web searches the model provider ran for this run (the agent's webSearch). A count only: the queries and the results are never recorded (ADR-0164 point 7). Absent on a run recorded before the count, and on a producer that does not stamp one |
| **promptTokens** | `integer` | optional | Prompt tokens the run consumed, summed over every model call of the run; stamped by the producer (the AI service) when the run ends. Absent means not recorded (a run recorded before the count, a producer that does not stamp one, or a provider that reported no usage), never zero: a reader shows it as not measured |
| **completionTokens** | `integer` | optional | Completion tokens the run generated, summed over every model call of the run; stamped by the producer (the AI service) when the run ends. Absent means not recorded, never zero: a reader shows it as not measured |
| **totalTokens** | `integer` | optional | Total tokens of the run (prompt plus completion), summed over every model call of the run; stamped by the producer (the AI service) when the run ends. Absent means not recorded, never zero: a reader shows it as not measured |
| **creditsUsed** | `number` | optional | AI credits the run cost, in the credit unit the usage reading serves (credits.usedThisMonth: 1 credit = $0.001, to three decimals; a unit of account, not a token count); stamped by the producer (the AI service) when the run ends. Absent means not recorded (a run recorded before the cost, or a producer that does not stamp one), never zero: a reader shows it as not measured |

### Allowed Values: `AiAgentRun.skipReason`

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

### Nested Shape: `AiAgentRun.startedBy`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | User id of the run's subject, the subject of every read and of the write: the person who ran it from the test panel, or the agent's AI service account for a background run |
| **name** | `string` | optional | Display name, when the store resolved one |

### Nested Shape: `AiAgentRun.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | ✅ | Error code of the failure, as the failing step answered it |
| **message** | `string` | ✅ | Why the run failed, in words the panel shows. A sentence that holds no field value and no reply text (ADR-0164 point 7): a failing step's own message can quote record content, so it is never copied here verbatim. At most 500 characters |
| **reason** | `Enum<'limit_exceeded' \| 'rounds_exhausted' \| 'tool_repeat' \| 'no_progress' \| …>` | optional | Why the run failed, as one closed word a reader shows in its own language. Absent on a run recorded before the word, and on a producer that does not stamp one; a reader shows message then, and also for a word it does not know |


---

## AiAgentRunAllowanceDetails

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageEn** | `string` | ✅ | The refusal sentence in English (error.message is the host's own language) |
| **upgrade** | `boolean` | optional | true: the next step is upgrading the plan |
| **topUp** | `boolean` | optional | true: a credit pack lifts the week, so buying one continues now |
| **resetsTonight** | `boolean` | optional | Whether the allowance resets at tonight's calendar boundary; a weekly window says when in resetsAt |
| **resetsAt** | `string` | ✅ | The moment the allowance frees up by itself (ISO 8601, UTC, Z); topUp or upgrade can free it sooner |


---

## AiAgentRunError

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'UNAUTHENTICATED' \| 'PERMISSION_DENIED' \| 'VALIDATION_ERROR' \| 'RESOURCE_NOT_FOUND' \| 'RECORD_NOT_FOUND' \| 'RESOURCE_CONFLICT' \| 'QUOTA_EXCEEDED' \| 'INTERNAL_ERROR' \| 'NOT_IMPLEMENTED' \| 'SERVICE_UNAVAILABLE'> \| Enum<'ROUTE_NOT_FOUND'>` | ✅ | Error code |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `{ reason: Enum<'agent_disabled' \| 'draft_not_found' \| 'draft_skill_unresolved' \| …>; skills?: string[]; violations?: string[] }` | optional | Present on a refusal with a named reason |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `AiAgentRunError.details`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **reason** | `Enum<'agent_disabled' \| 'draft_not_found' \| 'draft_skill_unresolved' \| …>` | ✅ | The named refusal |
| **skills** | `string[]` | optional | On draft_skill_unresolved: the skill names that did not resolve |
| **violations** | `string[]` | optional | On draft_outside_bounds: each bound the draft breaks, in the publish door's words |


---

## AiAgentRunErrorCode

### Union Options

This schema accepts one of the following structures:

#### Option 1

Allowed Values: `UNAUTHENTICATED`, `PERMISSION_DENIED`, `VALIDATION_ERROR`, `RESOURCE_NOT_FOUND`, `RECORD_NOT_FOUND`, `RESOURCE_CONFLICT`, `QUOTA_EXCEEDED`, `INTERNAL_ERROR`, `NOT_IMPLEMENTED`, `SERVICE_UNAVAILABLE`

---

#### Option 2

Allowed Values: `ROUTE_NOT_FOUND`

---


---

## AiAgentRunFailureReason

### Allowed Values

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

## AiAgentRunFieldValue

**Type:** `string | number | boolean`


---

## AiAgentRunQuery

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **package** | `string` | optional | Id of the package that holds the agent. Given, the name resolves inside that package only: an unknown package, or one that holds no agent of the name, is 404. Absent, the bare name resolves, and a name two packages hold is refused 409 RESOURCE_CONFLICT; retry with package |


---

## AiAgentRunRefusalReason

### Allowed Values

* `agent_disabled`
* `draft_not_found`
* `draft_skill_unresolved`
* `draft_outside_bounds`
* `agent_has_no_write_back`
* `record_not_of_write_back_object`
* `web_search_unavailable`


---

## AiAgentRunRequest

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **recordId** | `string` | ✅ | Id of the record to run on: a record of the object the agent's writeBack names, read as the caller |
| **dryRun** | `boolean` | ✅ | true: preview only. The model is called and the reply returned; nothing is written. false: the reply is written into the writeBack field of the record |
| **version** | `'published'` | optional | Run the published definition (absent reads as published) |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **recordId** | `string` | ✅ | Id of the record to run on: a record of the object the agent's writeBack names, read as the caller |
| **dryRun** | `true` | ✅ | Always true: a draft run is preview only |
| **version** | `'draft'` | ✅ | Run the saved draft, preview only |

---


---

## AiAgentRunResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **run** | `{ id: string; agentName: string; version: Enum<'published' \| 'draft'>; definitionVersion?: string; … }` | ✅ | The run, as recorded |
| **reply** | `string` | optional | The model's reply; absent when the model call failed |
| **values** | `Record<string, string \| number \| boolean>` | optional | The value the model gave each write-back field, by field name: what a run that writes writes, and what a preview would have written. Returned to the person who ran it only, and never stored. Absent when the model call failed, and on a producer that answers reply only |

### Nested Shape: `AiAgentRunResponse.run`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Run id: the performedBy.runId its write carries |
| **agentName** | `string` | ✅ | The agent that ran |
| **version** | `Enum<'published' \| 'draft'>` | ✅ | Which definition ran: the published one, or the saved draft |
| **definitionVersion** | `string` | optional | Which published definition ran, as the history of the agent numbers it; absent for a draft run |
| **object** | `string` | ✅ | Object of the record the run was given (the writeBack object at run time) |
| **recordId** | `string` | ✅ | The record the run was given |
| **field** | `string` | ✅ | The writeBack field at run time: where a write goes, or went; the first of fields when the target names several. Every run has one: an agent that declares no writeBack is refused before it runs (agent_has_no_write_back) |
| **fields** | `string[]` | optional | Every writeBack field at run time, in the order the definition names them (agentWriteBackTargets); field is the first. Absent on a run recorded before several fields, and on a producer that does not stamp it: read it as [field] then |
| **trigger** | `Enum<'test_panel' \| 'record_create' \| 'record_update' \| 'batch'>` | optional | What started the run: test_panel (a person, from the test panel), record_create or record_update (the agent's trigger, in the background), batch (an administrator over existing records, in the background). Absent reads as test_panel: a producer that predates background runs records no other kind |
| **startedBy** | `{ id: string; name?: string }` | optional | Who ran it. Absent until the account was entered: a queued run (listed as running), and a run skipped before the entrance (no_account among them) |
| **startedAt** | `string` | ✅ | Start time (ISO 8601) |
| **endedAt** | `string` | optional | End time (ISO 8601); absent while running |
| **durationMs** | `integer` | optional | Wall time of the run in milliseconds |
| **status** | `Enum<'running' \| 'succeeded' \| 'failed' \| 'skipped'>` | ✅ | running: not ended yet (a list read while it runs); succeeded: the model answered and, unless preview only, the reply was written; failed: the model call or the write failed, see error; skipped: a background run a check stopped before the model was called, see skipReason |
| **dryRun** | `boolean` | ✅ | Whether the run was preview only |
| **writeBack** | `Enum<'written' \| 'preview' \| 'refused' \| 'none'>` | ✅ | What the run did to the record |
| **error** | `{ code: string; message: string; reason?: Enum<'limit_exceeded' \| 'rounds_exhausted' \| 'tool_repeat' \| 'no_progress' \| …> }` | optional | Present when status is failed |
| **skipReason** | `Enum<'no_account' \| 'account_suspended' \| 'account_retired' \| 'agent_disabled' \| …>` | optional | Why the run was skipped; present when status is skipped |
| **chainRootRunId** | `string` | optional | Id of the first run of the agent chain this run belongs to (ADR-0165 D6); its own id on a run that started a chain. Absent on a run recorded before chains, and on a test-panel run whose producer does not stamp one |
| **webSearches** | `integer` | optional | How many web searches the model provider ran for this run (the agent's webSearch). A count only: the queries and the results are never recorded (ADR-0164 point 7). Absent on a run recorded before the count, and on a producer that does not stamp one |
| **promptTokens** | `integer` | optional | Prompt tokens the run consumed, summed over every model call of the run; stamped by the producer (the AI service) when the run ends. Absent means not recorded (a run recorded before the count, a producer that does not stamp one, or a provider that reported no usage), never zero: a reader shows it as not measured |
| **completionTokens** | `integer` | optional | Completion tokens the run generated, summed over every model call of the run; stamped by the producer (the AI service) when the run ends. Absent means not recorded, never zero: a reader shows it as not measured |
| **totalTokens** | `integer` | optional | Total tokens of the run (prompt plus completion), summed over every model call of the run; stamped by the producer (the AI service) when the run ends. Absent means not recorded, never zero: a reader shows it as not measured |
| **creditsUsed** | `number` | optional | AI credits the run cost, in the credit unit the usage reading serves (credits.usedThisMonth: 1 credit = $0.001, to three decimals; a unit of account, not a token count); stamped by the producer (the AI service) when the run ends. Absent means not recorded (a run recorded before the cost, or a producer that does not stamp one), never zero: a reader shows it as not measured |


---

## AiAgentRunSkipReason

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


---

## AiAgentRunStatus

running: not ended yet (a list read while it runs); succeeded: the model answered and, unless preview only, the reply was written; failed: the model call or the write failed, see error; skipped: a background run a check stopped before the model was called, see skipReason

### Allowed Values

* `running`
* `succeeded`
* `failed`
* `skipped`


---

## AiAgentRunTrigger

### Allowed Values

* `test_panel`
* `record_create`
* `record_update`
* `batch`


---

## AiAgentRunVersion

### Allowed Values

* `published`
* `draft`


---

## AiAgentRunWriteOutcome

### Allowed Values

* `written`
* `preview`
* `refused`
* `none`


---

## AiAgentRunsQuery

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **package** | `string` | optional | Id of the package that holds the agent. Given, the name resolves inside that package only: an unknown package, or one that holds no agent of the name, is 404. Absent, the bare name resolves, and a name two packages hold is refused 409 RESOURCE_CONFLICT; retry with package |
| **limit** | `integer` | optional | Page size, 1 to 100 (the producer's default when absent) |
| **cursor** | `string` | optional | The nextCursor of the previous page |
| **trigger** | `Enum<'background' \| 'test_panel' \| 'batch'>` | optional | Keep the runs a record save started (background: record_create, record_update), test-panel runs, or batch runs only |
| **status** | `Enum<'running' \| 'succeeded' \| 'failed' \| 'skipped'>` | optional | Keep runs with this status only (e.g. skipped, failed) |
| **writeBack** | `Enum<'written' \| 'preview' \| 'refused' \| 'none'>` | optional | Keep runs with this write outcome only (e.g. written) |
| **chainRootRunId** | `string` | optional | Keep this agent's runs in the agent chain this run started (ADR-0165 D6): the runs whose chainRootRunId is it |


---

## AiAgentRunsResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **runs** | `{ id: string; agentName: string; version: Enum<'published' \| 'draft'>; definitionVersion?: string; … }[]` | ✅ | Runs of this agent, newest first |
| **nextCursor** | `string` | optional | Cursor of the next page; absent on the last page |

### Nested Shape: `AiAgentRunsResponse.runs[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Run id: the performedBy.runId its write carries |
| **agentName** | `string` | ✅ | The agent that ran |
| **version** | `Enum<'published' \| 'draft'>` | ✅ | Which definition ran: the published one, or the saved draft |
| **definitionVersion** | `string` | optional | Which published definition ran, as the history of the agent numbers it; absent for a draft run |
| **object** | `string` | ✅ | Object of the record the run was given (the writeBack object at run time) |
| **recordId** | `string` | ✅ | The record the run was given |
| **field** | `string` | ✅ | The writeBack field at run time: where a write goes, or went; the first of fields when the target names several. Every run has one: an agent that declares no writeBack is refused before it runs (agent_has_no_write_back) |
| **fields** | `string[]` | optional | Every writeBack field at run time, in the order the definition names them (agentWriteBackTargets); field is the first. Absent on a run recorded before several fields, and on a producer that does not stamp it: read it as [field] then |
| **trigger** | `Enum<'test_panel' \| 'record_create' \| 'record_update' \| 'batch'>` | optional | What started the run: test_panel (a person, from the test panel), record_create or record_update (the agent's trigger, in the background), batch (an administrator over existing records, in the background). Absent reads as test_panel: a producer that predates background runs records no other kind |
| **startedBy** | `{ id: string; name?: string }` | optional | Who ran it. Absent until the account was entered: a queued run (listed as running), and a run skipped before the entrance (no_account among them) |
| **startedAt** | `string` | ✅ | Start time (ISO 8601) |
| **endedAt** | `string` | optional | End time (ISO 8601); absent while running |
| **durationMs** | `integer` | optional | Wall time of the run in milliseconds |
| **status** | `Enum<'running' \| 'succeeded' \| 'failed' \| 'skipped'>` | ✅ | running: not ended yet (a list read while it runs); succeeded: the model answered and, unless preview only, the reply was written; failed: the model call or the write failed, see error; skipped: a background run a check stopped before the model was called, see skipReason |
| **dryRun** | `boolean` | ✅ | Whether the run was preview only |
| **writeBack** | `Enum<'written' \| 'preview' \| 'refused' \| 'none'>` | ✅ | What the run did to the record |
| **error** | `{ code: string; message: string; reason?: Enum<'limit_exceeded' \| 'rounds_exhausted' \| 'tool_repeat' \| 'no_progress' \| …> }` | optional | Present when status is failed |
| **skipReason** | `Enum<'no_account' \| 'account_suspended' \| 'account_retired' \| 'agent_disabled' \| …>` | optional | Why the run was skipped; present when status is skipped |
| **chainRootRunId** | `string` | optional | Id of the first run of the agent chain this run belongs to (ADR-0165 D6); its own id on a run that started a chain. Absent on a run recorded before chains, and on a test-panel run whose producer does not stamp one |
| **webSearches** | `integer` | optional | How many web searches the model provider ran for this run (the agent's webSearch). A count only: the queries and the results are never recorded (ADR-0164 point 7). Absent on a run recorded before the count, and on a producer that does not stamp one |
| **promptTokens** | `integer` | optional | Prompt tokens the run consumed, summed over every model call of the run; stamped by the producer (the AI service) when the run ends. Absent means not recorded (a run recorded before the count, a producer that does not stamp one, or a provider that reported no usage), never zero: a reader shows it as not measured |
| **completionTokens** | `integer` | optional | Completion tokens the run generated, summed over every model call of the run; stamped by the producer (the AI service) when the run ends. Absent means not recorded, never zero: a reader shows it as not measured |
| **totalTokens** | `integer` | optional | Total tokens of the run (prompt plus completion), summed over every model call of the run; stamped by the producer (the AI service) when the run ends. Absent means not recorded, never zero: a reader shows it as not measured |
| **creditsUsed** | `number` | optional | AI credits the run cost, in the credit unit the usage reading serves (credits.usedThisMonth: 1 credit = $0.001, to three decimals; a unit of account, not a token count); stamped by the producer (the AI service) when the run ends. Absent means not recorded (a run recorded before the cost, or a producer that does not stamp one), never zero: a reader shows it as not measured |


---

## AiAgentRunsTriggerFilter

### Allowed Values

* `background`
* `test_panel`
* `batch`


---

## AiAgentWebSearchAvailability

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **asks** | `boolean` | ✅ | Whether the agent's published definition sets webSearch; false when there is none to read: never published, a published record that no longer parses, or no agent of that name |
| **available** | `true` | ✅ | A run of this agent can search the web in this environment |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **asks** | `boolean` | ✅ | Whether the agent's published definition sets webSearch; false when there is none to read: never published, a published record that no longer parses, or no agent of that name |
| **available** | `false` | ✅ | A run of this agent cannot search the web in this environment |
| **cause** | `Enum<'setting_off' \| 'setting_unreadable' \| 'provider_unsupported'>` | ✅ | Why not: which fix applies |
| **message** | `string` | ✅ | The host's English sentence for the cause, worded for a refused run; for logs and as a fallback. A client words its own line from cause instead. It names no model |

---


---

## AiAgentWebSearchUnavailableCause

### Allowed Values

* `setting_off`
* `setting_unreadable`
* `provider_unsupported`


---

