# Ai Agent Background — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

The background routes of a customer-built agent (ADR-0165 D3, D4 and D6,
card objectstack#40917): which AI service account a background run runs as,
the agent's background switch, and why the agent is not running in the
background, read and written from the agent's page in Studio.

| Method | Path | Request | `data` on success |
|:--|:--|:--|:--|
| GET | `/api/v1/ai/agents/:agentName/background` | none | `AiAgentBackgroundSchema` |
| PUT | `/api/v1/ai/agents/:agentName/background` | [`AiAgentBackgroundSchema](AiAgentBackgroundUpdateRequestSchema`) |

Both also take the run route's query, `AiAgentRunQuerySchema`.

Like the run routes (`./ai-agent-run.zod.ts`), these describe the wire and
not a protocol this repository serves. The producer is cloud's AI service,
the host of the agent-run dispatcher (`AGENT_RUN_DISPATCHER_SERVICE`), which
keeps the binding and the switch: the binding is runtime data, never part of
the agent's definition (D4, "Which account is runtime data, not metadata").
Every success body is the platform envelope `{ success: true, data }`, and
each response schema here is the `data` payload. A failure body is
`{ success: false, error }` with `error` an `AiAgentBackgroundErrorSchema`.

The framework door answers ahead of any handler, with no `details`
(`packages/runtime` `domains/ai.ts`): 401 UNAUTHENTICATED for a caller with
no session, 501 NOT_IMPLEMENTED when the deployment serves no AI, and 503
SERVICE_UNAVAILABLE before the AI routes are published. A deployment whose
AI service predates these routes answers 404 ROUTE_NOT_FOUND (the
dispatcher's code). The open edition registers no dispatcher and runs no
agent in the background (D3), so a client reads 501 and 404
ROUTE_NOT_FOUND as `AiAgentBackgroundNotRunningReasonSchema`'s
`not_configured`: the trigger saves and publishes, and nothing runs.

**Who may call.** `GET` admits the callers the run routes admit (ADR-0164
D3: the `manage_metadata` capability); anyone else is refused 403
PERMISSION_DENIED. `PUT` admits an administrator of the agent's
organization only (D4: the binding is an organization administrator's
write), judged by the host on every call; anyone else, an author included,
is refused 403 PERMISSION_DENIED. `GET` answers `canChange`, the host's own
answer to whether this caller may `PUT`, so a client draws a read-only face
from it and derives no administrator predicate of its own.

**Which agent a name means.** An agent's name is unique inside its package,
not across packages (ADR-0150 D3/D4), so both routes take the run routes'
optional `package`. The set is closed: another key, or an empty `package`, is
400 VALIDATION_ERROR. Given, the name means the agent that package holds,
published or saved as a draft only: an unknown package, or one that holds no
agent of the name, is 404 RESOURCE_NOT_FOUND. Absent, the bare name resolves,
and a name two packages hold is refused 409 RESOURCE_CONFLICT with no
`details`, so the caller retries with `package`. The message names the holders
only to a caller who may author metadata, so a client shows it as it stands
and never matches on it.

**One account and one switch for each agent name.** The host keeps one binding
and one switch for the agent's NAME, whichever package holds it. When two
packages hold an agent of the name, both agents share that one state:
`account` and `switch` read the same through either package, and a `PUT`
through one changes both, so a client that shows one of the two agents says
that a change applies to both. An agent that takes a name already held, as a
copied app's does, starts with the account and the switch the name has. The
rest of the answer is the addressed agent's own: `notRunningReason` reads its
trigger, its `active` and its activation switch, `writeBackAccess` its
`writeBack`, and `lastRun`, `runsLast24Hours` and `lastRefusal` its runs, as
its runs list does.

**A binding grants nothing.** Binding an account adds no grant to it: a
background run reads and writes with the account's own grants (D4, "The
platform adds no grant").

> **Source:** `packages/spec/src/api/ai-agent-background.zod.ts`

## TypeScript Usage

```typescript
import { AiAgentBackgroundSchema, AiAgentBackgroundAccountSchema, AiAgentBackgroundAccountStateSchema, AiAgentBackgroundErrorSchema, AiAgentBackgroundErrorCodeSchema, AiAgentBackgroundLastRunSchema, AiAgentBackgroundLinksSchema, AiAgentBackgroundNotRunningReasonSchema, AiAgentBackgroundRefusalSchema, AiAgentBackgroundRefusalReasonSchema, AiAgentBackgroundSwitchSchema, AiAgentBackgroundUpdateRequestSchema, AiAgentBackgroundWriteBackAccessSchema } from '@objectstack/spec/api';
import type { AiAgentBackground, AiAgentBackgroundAccount, AiAgentBackgroundAccountState, AiAgentBackgroundError, AiAgentBackgroundErrorCode, AiAgentBackgroundLastRun, AiAgentBackgroundLinks, AiAgentBackgroundNotRunningReason, AiAgentBackgroundRefusal, AiAgentBackgroundRefusalReason, AiAgentBackgroundSwitch, AiAgentBackgroundUpdateRequest, AiAgentBackgroundWriteBackAccess } from '@objectstack/spec/api';

// Validate data
const result = AiAgentBackgroundSchema.parse(data);
```

---

## AiAgentBackground

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **agentName** | `string` | ✅ | The agent |
| **account** | `{ id: string; name: string; email?: string; owner: object; … } \| null` | ✅ | The bound AI service account; null while none is bound |
| **switch** | `{ enabled: boolean; changedBy?: object; changedAt?: string }` | ✅ | The background switch |
| **notRunningReason** | `Enum<'not_configured' \| 'free_plan' \| 'agent_disabled' \| 'agent_inactive' \| 'no_trigger' \| 'no_account' \| 'account_suspended' \| 'account_retired' \| 'no_seat' \| 'paused'>` | optional | Why the agent is not running in the background now; absent when it is |
| **lastRun** | `{ id: string; startedAt: string; status: Enum<'running' \| 'succeeded' \| 'failed' \| 'skipped'> }` | optional | The latest background run; absent before the first |
| **runsLast24Hours** | `integer` | optional | How many background runs started in the last 24 hours, skipped runs not counted |
| **lastRefusal** | `{ bound: Enum<'chain_cap' \| 'rate'>; at: string; runId: string; recordId: string; … }` | optional | The most recent refusal by the chain's cap or the rate; absent when there was none |
| **writeBackAccess** | `Enum<'ok' \| 'cannot_read_object' \| 'cannot_edit_field'>` | optional | Whether the bound account's object and field grants let it read the object and edit the field of the published definition's writeBack (grants only, never record-level access); given whether or not a trigger is published; absent when the host did not check: no account is bound, the published definition has no writeBack, or the host predates the check |
| **canChange** | `boolean` | ✅ | Whether this caller may PUT: the host's answer (an administrator of the agent's organization, ADR-0165 D4) |
| **links** | `{ plan?: string; seats?: string }` | optional | The host's pages for its plan and seats, where it has them |

### Nested Shape: `AiAgentBackground.account`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | User id of the account (a sys_user row of kind agent, ADR-0151 D1) |
| **name** | `string` | ✅ | The account's display name |
| **email** | `string` | optional | The account's address, when it has one a person would recognise |
| **owner** | `{ id: string; name?: string }` | ✅ | The person accountable for the account. Accountability, not authority: the owner's grants never reach it |
| **permissionSets** | `{ name: string; label?: string }[]` | ✅ | The permission sets assigned to the account, directly: what a background run may read and write |
| **state** | `Enum<'ok' \| 'suspended' \| 'retired' \| 'no_seat'>` | ✅ | Whether the account can run the agent now |

### Nested Shape: `AiAgentBackground.switch`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | true: background runs start when the trigger fires; false: none start |
| **changedBy** | `{ id: string; name?: string }` | optional | Who last changed it; absent while it has never been changed |
| **changedAt** | `string` | optional | When it was last changed (ISO 8601); absent while it has never been changed |

### Nested Shape: `AiAgentBackground.lastRun`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Run id |
| **startedAt** | `string` | ✅ | Start time (ISO 8601) |
| **status** | `Enum<'running' \| 'succeeded' \| 'failed' \| 'skipped'>` | ✅ | How it ended |

### Nested Shape: `AiAgentBackground.lastRefusal`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **bound** | `Enum<'chain_cap' \| 'rate'>` | ✅ | chain_cap: the chain held the cap's number of runs; rate: the record's rate was reached |
| **at** | `string` | ✅ | When it was refused (ISO 8601) |
| **runId** | `string` | ✅ | Id of the skipped run the refusal is recorded as |
| **recordId** | `string` | ✅ | The record whose save was refused |
| **chainRootRunId** | `string` | optional | Id of the first run of the chain the save belonged to; present on chain_cap, and on rate when the save carried a chain |

### Nested Shape: `AiAgentBackground.links`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **plan** | `string` | optional | URL of the page where the organization's plan is seen and changed |
| **seats** | `string` | optional | URL of the page where the organization's seats are managed |


---

## AiAgentBackgroundAccount

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | User id of the account (a sys_user row of kind agent, ADR-0151 D1) |
| **name** | `string` | ✅ | The account's display name |
| **email** | `string` | optional | The account's address, when it has one a person would recognise |
| **owner** | `{ id: string; name?: string }` | ✅ | The person accountable for the account. Accountability, not authority: the owner's grants never reach it |
| **permissionSets** | `{ name: string; label?: string }[]` | ✅ | The permission sets assigned to the account, directly: what a background run may read and write |
| **state** | `Enum<'ok' \| 'suspended' \| 'retired' \| 'no_seat'>` | ✅ | Whether the account can run the agent now |

### Nested Shape: `AiAgentBackgroundAccount.owner`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | User id of the accountable owner (ADR-0151 D1) |
| **name** | `string` | optional | Display name, when the store resolved one |

### Nested Shape: `AiAgentBackgroundAccount.permissionSets[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Permission set name |
| **label** | `string` | optional | Display label, when it has one |


---

## AiAgentBackgroundAccountState

### Allowed Values

* `ok`
* `suspended`
* `retired`
* `no_seat`


---

## AiAgentBackgroundError

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'UNAUTHENTICATED' \| 'PERMISSION_DENIED' \| 'VALIDATION_ERROR' \| 'RESOURCE_NOT_FOUND' \| 'RESOURCE_CONFLICT' \| 'INTERNAL_ERROR' \| 'NOT_IMPLEMENTED' \| 'SERVICE_UNAVAILABLE'> \| Enum<'ROUTE_NOT_FOUND'>` | ✅ | Error code |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `{ reason: Enum<'account_not_found' \| 'account_not_agent' \| 'account_suspended' \| …>; boundAgent?: object }` | optional | Present on a refusal with a named reason |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `AiAgentBackgroundError.details`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **reason** | `Enum<'account_not_found' \| 'account_not_agent' \| 'account_suspended' \| …>` | ✅ | The named refusal |
| **boundAgent** | `{ name: string; label?: string }` | optional | On account_bound_elsewhere: the agent the account already serves, present only when this caller would be admitted by GET on that agent's own background route, in the scope that agent lives in. When absent, the host names that agent nowhere in the answer, message included. Absent on every other reason |


---

## AiAgentBackgroundErrorCode

### Union Options

This schema accepts one of the following structures:

#### Option 1

Allowed Values: `UNAUTHENTICATED`, `PERMISSION_DENIED`, `VALIDATION_ERROR`, `RESOURCE_NOT_FOUND`, `RESOURCE_CONFLICT`, `INTERNAL_ERROR`, `NOT_IMPLEMENTED`, `SERVICE_UNAVAILABLE`

---

#### Option 2

Allowed Values: `ROUTE_NOT_FOUND`

---


---

## AiAgentBackgroundLastRun

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Run id |
| **startedAt** | `string` | ✅ | Start time (ISO 8601) |
| **status** | `Enum<'running' \| 'succeeded' \| 'failed' \| 'skipped'>` | ✅ | How it ended |


---

## AiAgentBackgroundLinks

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **plan** | `string` | optional | URL of the page where the organization's plan is seen and changed |
| **seats** | `string` | optional | URL of the page where the organization's seats are managed |


---

## AiAgentBackgroundNotRunningReason

### Allowed Values

* `not_configured`
* `free_plan`
* `agent_disabled`
* `agent_inactive`
* `no_trigger`
* `no_account`
* `account_suspended`
* `account_retired`
* `no_seat`
* `paused`


---

## AiAgentBackgroundRefusal

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **bound** | `Enum<'chain_cap' \| 'rate'>` | ✅ | chain_cap: the chain held the cap's number of runs; rate: the record's rate was reached |
| **at** | `string` | ✅ | When it was refused (ISO 8601) |
| **runId** | `string` | ✅ | Id of the skipped run the refusal is recorded as |
| **recordId** | `string` | ✅ | The record whose save was refused |
| **chainRootRunId** | `string` | optional | Id of the first run of the chain the save belonged to; present on chain_cap, and on rate when the save carried a chain |


---

## AiAgentBackgroundRefusalReason

### Allowed Values

* `account_not_found`
* `account_not_agent`
* `account_suspended`
* `account_retired`
* `account_bound_elsewhere`
* `free_plan`


---

## AiAgentBackgroundSwitch

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | true: background runs start when the trigger fires; false: none start |
| **changedBy** | `{ id: string; name?: string }` | optional | Who last changed it; absent while it has never been changed |
| **changedAt** | `string` | optional | When it was last changed (ISO 8601); absent while it has never been changed |

### Nested Shape: `AiAgentBackgroundSwitch.changedBy`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | User id of the administrator who last changed it |
| **name** | `string` | optional | Display name, when the store resolved one |


---

## AiAgentBackgroundUpdateRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **accountId** | `string` | optional | User id of the AI service account to bind: an account of kind agent in the agent's organization (ADR-0165 D4) |
| **enabled** | `boolean` | optional | Turn the background switch on (true) or off (false) |


---

## AiAgentBackgroundWriteBackAccess

### Allowed Values

* `ok`
* `cannot_read_object`
* `cannot_edit_field`


---

