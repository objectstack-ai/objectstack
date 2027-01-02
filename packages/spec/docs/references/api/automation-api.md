# Automation Api schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Automation API Protocol

Defines REST CRUD endpoint schemas for managing automation flows,
triggering executions, and querying execution history.

Base path: /api/v1/automation

The wire paths the platform serves: the dispatcher mounts this door at its
`prefix` (default `/api/v1`, the one `objectstack serve` uses) plus
`/automation`. A drift pin in `@objectstack/runtime`
(`automation-api-contract-mounts.test.ts`) holds every `path` in
`AutomationApiContracts` to that mount table.

The flow LIST is not on this door. Flows are metadata (ADR-0106), and the
governed read of them is `GET /api/v1/meta/flow` (`client.meta.getItems`);
the former `GET /api/v1/automation` list route, its request/response schemas
and `client.automation.list` are retired (ADR-0087 semantic entry
`automation-flow-list-route-retired`).

The toggle door switches PACKAGED flows only: a flow a code package ships.
It records the installation's choice in the packaged-metadata activation
ledger (ADR-0126 §7.2). A flow authored in the deployment is not switched
there. Its switch is its own `status`: `'obsolete'` disarms it and
`'active'` arms it, published with the complete definition through
`PUT /api/v1/automation/:name`. The toggle door refuses such a flow with
409 `RESOURCE_CONFLICT`, names that switch, and changes nothing. It refuses
the same way a switch ON of a packaged flow whose own `status` disables it
(`'obsolete'` / `'invalid'`): the ledger row alone would leave the flow off
while the caller read it as on, so it answers 409 `RESOURCE_CONFLICT`,
names publishing the definition `'active'`, and writes nothing. A switch
OFF of such a flow is accepted and records the choice.

**Endpoints**
```
GET    /api/v1/automation/:name                — Get flow
POST   /api/v1/automation                      — Create flow
PUT    /api/v1/automation/:name                — Update flow
DELETE /api/v1/automation/:name                — Delete flow
POST   /api/v1/automation/:name/trigger        — Trigger flow execution
POST   /api/v1/automation/:name/toggle         — Enable/disable a packaged flow
POST   /api/v1/automation/:name/clone          — Copy a flow, switched off, into a package
GET    /api/v1/automation/:name/runs           — List execution runs
GET    /api/v1/automation/:name/runs/:runId    — Get single execution run
POST   /api/v1/automation/_record-starts       — Flows a proposed record update would start
POST   /api/v1/automation/_source-trial        — Test one read of a connector source
```

> **Source:** `packages/spec/src/api/automation-api.zod.ts`

## TypeScript Usage

```typescript
import { AutomationApiErrorCode, AutomationFlowPathParamsSchema, AutomationRunPathParamsSchema, CloneFlowRequestSchema, CloneFlowResponseSchema, ConnectorSourceTrialReportSchema, ConnectorSourceTrialRequestSchema, ConnectorSourceTrialResponseSchema, DeleteFlowRequestSchema, DeleteFlowResponseSchema, FlowFailureDetailsSchema, FlowInnerRefusalSchema, GetFlowRequestSchema, GetFlowResponseSchema, GetRunRequestSchema, GetRunResponseSchema, ListRunsRequestSchema, ListRunsResponseSchema, PurgeSyncedRowsRequestSchema, PurgeSyncedRowsResponseSchema, RecordUpdateStartSchema, RecordUpdateStartsRequestSchema, RecordUpdateStartsResponseSchema, ResumeFailureDetailsSchema, RunPullJobRequestSchema, RunPullJobResponseSchema, ToggleFlowRequestSchema, ToggleFlowResponseSchema, TriggerFlowRequestSchema, TriggerFlowResponseSchema, UpdateFlowRequestSchema, UpdateFlowResponseSchema } from '@objectstack/spec/api';
import type { AutomationApiErrorCode, AutomationFlowPathParams, AutomationRunPathParams, CloneFlowRequest, CloneFlowResponse, ConnectorSourceTrialReport, ConnectorSourceTrialRequest, ConnectorSourceTrialResponse, DeleteFlowRequest, DeleteFlowResponse, FlowFailureDetails, FlowInnerRefusal, GetFlowRequest, GetFlowResponse, GetRunRequest, GetRunResponse, ListRunsRequest, ListRunsResponse, PurgeSyncedRowsRequest, PurgeSyncedRowsResponse, RecordUpdateStart, RecordUpdateStartsRequest, RecordUpdateStartsResponse, ResumeFailureDetails, RunPullJobRequest, RunPullJobResponse, ToggleFlowRequest, ToggleFlowResponse, TriggerFlowRequest, TriggerFlowResponse, UpdateFlowRequest, UpdateFlowResponse } from '@objectstack/spec/api';

// Validate data
const result = AutomationApiErrorCode.parse(data);
```

---

## AutomationApiErrorCode

### Allowed Values

* `flow_not_found`
* `flow_already_exists`
* `flow_validation_failed`
* `flow_disabled`
* `execution_not_found`
* `execution_failed`
* `execution_timeout`
* `node_executor_not_found`
* `concurrent_execution_limit`


---

## AutomationFlowPathParams

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Flow machine name (snake_case) |


---

## AutomationRunPathParams

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Flow machine name (snake_case) |
| **runId** | `string` | ✅ | Execution run ID |


---

## CloneFlowRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | The copy's machine name — mandatory, and a name no flow uses (ADR-0126 §7.1): the automation engine keys flows by bare name, so a taken name is refused 409 `RESOURCE_CONFLICT`. |
| **label** | `string` | ✅ | The copy's display name — mandatory, so the copy and its source are told apart in every list. |
| **package** | `string` | optional | Id of the package the copy lands in. Given, it must be an installed, writable package whose dependency closure holds the source's package: an unknown or read-only one is refused 422 `WRITABLE_PACKAGE_REQUIRED`, one that declares no dependency path to the source's package 409 `RESOURCE_CONFLICT`, and nothing is written. Omitted, the copy lands in the source's paired customization package `<base>.custom`, created on first use; a source no read-only package ships has no pair, and the request is refused 400 `VALIDATION_FAILED` located on this member. |


---

## CloneFlowResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ flow: object; packageId: string; notice: string; noticeCode?: string }` | ✅ |  |

### Nested Shape: `CloneFlowResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `CloneFlowResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `CloneFlowResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **flow** | `{ name: string; label: string; description?: string; successMessage?: string; … }` | ✅ | The copy as stored: switched off, in `packageId`, with no lineage. |
| **packageId** | `string` | ✅ | The package the copy landed in: the one the request named, else the source's paired customization package `<base>.custom`. |
| **notice** | `string` | ✅ | One line for the administrator, in the server's words: the copy is switched off until someone switches it on, and its references are not re-pointed. |
| **noticeCode** | `string` | optional | A stable code naming the `notice` sentence beside it, so a client can show that sentence in its own language: a client maps a code it knows to its own translated sentence, and falls back to `notice` verbatim for a code it does not know or when this key is absent (an older server sends none). The values are the server's; `notice` stays the English fallback. |


---

## ConnectorSourceTrialReport

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **outcome** | `Enum<'records' \| 'no_records' \| 'no_list' \| 'not_json' \| 'unauthorized' \| 'not_found' \| 'rejected' \| 'rate_limited' \| 'source_error' \| 'unreachable' \| 'timed_out'>` | ✅ | How the first page went. `records`: read. `no_records`: a list with nothing in it. `no_list`: the answer holds no list of records, or none at `recordsPath`. `not_json`: the answer is not JSON. `unauthorized`: the source refused the connector's credential, or there is none to send. `not_found`: it knows no such address. `rejected`: it refused the request for another reason. `rate_limited`: it asks for fewer calls. `source_error`: it failed itself. `unreachable`: no answer came back. `timed_out`: no answer came back in time. |
| **sourceStatus** | `integer` | optional | The HTTP status the source answered the first page with, when it answered. |
| **calls** | `integer` | ✅ | How often the connector was called: at most 3. The connector itself may send one call again after an error or a rate limit. |
| **durationMs** | `integer` | ✅ | How long the test took, in milliseconds. |
| **lists** | `{ path: string; records: integer }[]` | ✅ | The lists of records the first answer holds, the likeliest first. |
| **recordsPath** | `string` | optional | The list that was read. |
| **records** | `integer` | ✅ | Records on the first page. `fields` counts over all of them. |
| **fields** | `{ name: string; parent?: string; type: Enum<'text' \| 'integer' \| 'number' \| 'boolean' \| 'date' \| 'datetime' \| 'odata_date' \| …>; filled: integer; … }[]` | ✅ | The fields of the records, in the order they first appear. |
| **fieldsLeftOut** | `integer` | ✅ | Fields found beyond the ones listed. |
| **sample** | `Record<string, string \| number \| boolean \| null>[]` | ✅ | At most 20 records, top-level fields only. A long text is cut, and an object or a list is its JSON text, cut. |
| **keys** | `string[]` | ✅ | Fields that can tell one record from another, the likeliest first: filled in every record of the page and different in each. |
| **changeTimes** | `{ field: string; testFrom?: string }[]` | ✅ | Fields that can say when a record was last changed, the likeliest first. |
| **paging** | `{ state: Enum<'proven' \| 'complete' \| 'repeated' \| 'unknown' \| 'marker_missing' \| …>; style?: Enum<'page' \| 'cursor' \| 'offset' \| 'none'>; param?: string; nextPath?: string; … }` | ✅ | Whether every page can be read. Only `proven` and `complete` say so. |
| **watermark** | `{ state: Enum<'kept' \| 'ignored' \| 'unproven'> }` | optional | The answer to a `watermark` test; absent when none was asked or the source did not answer with a list. |

### Nested Shape: `ConnectorSourceTrialReport.lists[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | ✅ | Dot path to the list, as `connectorSource.recordsPath` takes it. |
| **records** | `integer` | ✅ | How many records the list holds on this page. |

### Nested Shape: `ConnectorSourceTrialReport.fields[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | The key in the record. With `parent`, the key inside that object. |
| **parent** | `string` | optional | The key of the object this one is inside. |
| **type** | `Enum<'text' \| 'integer' \| 'number' \| 'boolean' \| 'date' \| 'datetime' \| 'odata_date' \| …>` | ✅ | What the values are. `odata_date` is the text form `/Date(…)/`. `unknown`: no record of the page holds a value. |
| **filled** | `integer` | ✅ | Records of the page that hold a value here. |
| **problem** | `Enum<'nested' \| 'object' \| 'list' \| 'odata_date' \| 'inexact' \| 'undeclared'>` | optional | Why a sync cannot copy the field. `nested`: it is inside an object, and a sync copies top-level fields. `object`, `list`: the value is not one value. `odata_date`: a date field refuses this form. `inexact`: whole numbers too large to arrive with every digit. `undeclared`: the connector's OpenAPI document does not declare it, so the sync is refused. |

### Nested Shape: `ConnectorSourceTrialReport.changeTimes[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **field** | `string` | ✅ | A date and time that every record of the page holds. |
| **testFrom** | `string` | optional | The time to send as `watermark.from` to test a "changed since" parameter. Absent when the page holds too few different times to tell. |

### Nested Shape: `ConnectorSourceTrialReport.paging`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **state** | `Enum<'proven' \| 'complete' \| 'repeated' \| 'unknown' \| 'marker_missing' \| …>` | ✅ | `proven`: the second page held new records, by the first of `keys` (but see `repeated`), and a sync could go on from it. `complete`: the source says, or an empty second page shows, that the first page is everything. `repeated`: the second page held nothing new, or the same records by all their other fields where the first of `keys` is not named as an id, or named the cursor it was sent, so the source does not page by this parameter. `unknown`: the first answer does not say how to ask for more, or names a parameter that a sync cannot send or cannot start by. `marker_missing`: the first answer holds nothing at `nextPath`, or no next page there while it says elsewhere that there is more; a sync would read no further than this page. `marker_is_link`: the next page is named by a link only, which a sync cannot follow. `zero_based`: the source counts its pages from 0 and a sync from 1, as its answer says or as page 1 shows, which does not hold the first records. `second_page_empty`: the second page held no records though the source says that there is more; it may count its pages from 0, or take another parameter. `second_page_failed`: the source did not answer the second page, or the first one asked for by the parameter, with a list, or a sync could not go on from it; or the call that compares page 1 with an answer to no page ended in a timeout, no answer, a rate limit or an error on the way, which the next test may not meet. `not_tried`: the test brought no records (any `outcome` but `records`), or the request asked for no second page (`paging` with style `none`, or a `watermark` test). |
| **style** | `Enum<'page' \| 'cursor' \| 'offset' \| 'none'>` | optional | The convention that was tried; at `complete` with nothing to try, the one the answer suggests. With `param` and `nextPath` it is a `connectorSource.paging` block. |
| **param** | `string` | optional |  |
| **nextPath** | `string` | optional | Where the next cursor, the "more pages" marker or the link was found or looked for. |
| **sourceStatus** | `integer` | optional | The HTTP status the source answered with, at `second_page_failed`. |
| **startUnchecked** | `boolean` | optional | `true` at a `second_page_failed` where every page the test asked for beyond the first was read as a sync needs it, and only the call that checks where the source starts ended in a timeout, no answer, a rate limit or an error on the way. The paging stands but for its start: where the source counts its pages from 0, a sync by it leaves out the first page. Absent, the pages themselves are not proven. |

### Nested Shape: `ConnectorSourceTrialReport.watermark`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **state** | `Enum<'kept' \| 'ignored' \| 'unproven'>` | ✅ | `kept`: every record is from that time on, and some are later. `ignored`: the source sent a record from before it, or one with no time. `unproven`: no later record came back, so the test cannot tell. |


---

## ConnectorSourceTrialRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **package** | `string` | ✅ | The package the mapping would belong to: a package id, or `_env` for the environment. The connector name is resolved from it, as the mapping's pull resolves it. |
| **connector** | `string` | ✅ | Name of a declared `rest` or `openapi` connector instance. |
| **action** | `string` | ✅ | The action that reads the records: `request` on a `rest` connector, the key of an operation declared a read (`GET` or `HEAD`) on an `openapi` one. |
| **path** | `string \| Record<string, string \| number \| boolean>` | optional | On a `rest` connector, the path appended to its base URL. On an `openapi` one, the values of the operation's path parameters, by name. |
| **query** | `Record<string, string \| number \| boolean \| (string \| number \| boolean)[]>` | optional | Fixed query parameters, by name. |
| **recordsPath** | `string` | optional | Dot path to the list of records in the action's result, such as `body.results`. Omitted, the first of the lists the answer holds is read. |
| **paging** | `{ style: Enum<'page' \| 'cursor' \| 'offset' \| 'none'>; param?: string; nextPath?: string }` | optional | How the source pages. Omitted, the test looks for it in the first answer and tries what it finds. |
| **watermark** | `{ field: string; param: string; from: string }` | optional | Test the "changed since" parameter instead of the paging: one call, and the answer says whether the source kept to it. |

### Nested Shape: `ConnectorSourceTrialRequest.paging`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **style** | `Enum<'page' \| 'cursor' \| 'offset' \| 'none'>` | ✅ | As `connectorSource.paging.style`. `none` states that one answer is everything, and no second page is asked for. |
| **param** | `string` | optional | The query parameter that receives the page, offset or cursor. Required for every style but `none`. |
| **nextPath** | `string` | optional | Dot path to the next cursor, or to the marker that says there are more pages. Required for `cursor`. |

### Nested Shape: `ConnectorSourceTrialRequest.watermark`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **field** | `string` | ✅ | The field that holds when a record was last changed. |
| **param** | `string` | ✅ | The query parameter that asks for the records changed since a time. |
| **from** | `string` | ✅ | The time to ask from: the `testFrom` an earlier test answered for this field. |


---

## ConnectorSourceTrialResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ outcome: Enum<'records' \| 'no_records' \| 'no_list' \| 'not_json' \| 'unauthorized' \| 'not_found' \| …>; sourceStatus?: integer; calls: integer; durationMs: integer; … }` | ✅ |  |

### Nested Shape: `ConnectorSourceTrialResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `ConnectorSourceTrialResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `ConnectorSourceTrialResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **outcome** | `Enum<'records' \| 'no_records' \| 'no_list' \| 'not_json' \| 'unauthorized' \| 'not_found' \| …>` | ✅ | How the first page went. `records`: read. `no_records`: a list with nothing in it. `no_list`: the answer holds no list of records, or none at `recordsPath`. `not_json`: the answer is not JSON. `unauthorized`: the source refused the connector's credential, or there is none to send. `not_found`: it knows no such address. `rejected`: it refused the request for another reason. `rate_limited`: it asks for fewer calls. `source_error`: it failed itself. `unreachable`: no answer came back. `timed_out`: no answer came back in time. |
| **sourceStatus** | `integer` | optional | The HTTP status the source answered the first page with, when it answered. |
| **calls** | `integer` | ✅ | How often the connector was called: at most 3. The connector itself may send one call again after an error or a rate limit. |
| **durationMs** | `integer` | ✅ | How long the test took, in milliseconds. |
| **lists** | `{ path: string; records: integer }[]` | ✅ | The lists of records the first answer holds, the likeliest first. |
| **recordsPath** | `string` | optional | The list that was read. |
| **records** | `integer` | ✅ | Records on the first page. `fields` counts over all of them. |
| **fields** | `{ name: string; parent?: string; type: Enum<'text' \| 'integer' \| 'number' \| 'boolean' \| 'date' \| 'datetime' \| 'odata_date' \| …>; filled: integer; … }[]` | ✅ | The fields of the records, in the order they first appear. |
| **fieldsLeftOut** | `integer` | ✅ | Fields found beyond the ones listed. |
| **sample** | `Record<string, string \| number \| boolean \| null>[]` | ✅ | At most 20 records, top-level fields only. A long text is cut, and an object or a list is its JSON text, cut. |
| **keys** | `string[]` | ✅ | Fields that can tell one record from another, the likeliest first: filled in every record of the page and different in each. |
| **changeTimes** | `{ field: string; testFrom?: string }[]` | ✅ | Fields that can say when a record was last changed, the likeliest first. |
| **paging** | `{ state: Enum<'proven' \| 'complete' \| 'repeated' \| 'unknown' \| 'marker_missing' \| …>; style?: Enum<'page' \| 'cursor' \| 'offset' \| 'none'>; param?: string; nextPath?: string; … }` | ✅ | Whether every page can be read. Only `proven` and `complete` say so. |
| **watermark** | `{ state: Enum<'kept' \| 'ignored' \| 'unproven'> }` | optional | The answer to a `watermark` test; absent when none was asked or the source did not answer with a list. |


---

## DeleteFlowRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Flow machine name (snake_case) |


---

## DeleteFlowResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ name: string; deleted: boolean }` | ✅ |  |

### Nested Shape: `DeleteFlowResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `DeleteFlowResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `DeleteFlowResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Name of the deleted flow |
| **deleted** | `boolean` | ✅ | Whether the flow was deleted |


---

## FlowFailureDetails

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **errorMessage** | `string` | optional | The flow author's own failure text (`flow.errorMessage`, rendered by the engine), copied verbatim from `AutomationResult.errorMessage`; absent when the author wrote none |
| **summary** | `{ selected: integer; acted: integer; skipped: integer; unmeasured?: integer; … }` | optional | The run's per-node accounting (`AutomationResult.summary`) - which node failed; absent when the engine measured none |
| **innerRefusal** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; message: string }` | optional | The refusal a node met inside the run (a data node's read or write, a `script` node's function resolution, or a `subflow` or `map` step's child flow start refused against the child's `requiredPermissions`; `AutomationResult.innerRefusal`): `{ code, message }`, `code` in its wire spelling (e.g. `UNIQUE_VIOLATION`). Absent when the failure met no refusal |

### Nested Shape: `FlowFailureDetails.summary`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **selected** | `integer` | ✅ | Total records read by the run |
| **acted** | `integer` | ✅ | Total records written / effects dispatched by the run |
| **skipped** | `integer` | ✅ | Total node executions a closed gate prevented |
| **unmeasured** | `integer` | optional | Total executions that may have caused an effect the platform cannot count. Absent = not tracked (an older run), which is not the same as zero. |
| **failed** | `integer` | optional | Total node executions that failed — a fold of `nodes[].failures`, INCLUDING what a delegating node (`subflow` / `map`) rolled up from a child run that COMPLETED while containing failures: this total answers "what did this run cause", subflows included, so a parent whose child lost rows does not read `failed: 0`. A child that FAILED — whether or not it also contained failures before it failed — counts once, as the delegating step's own failure, and its own `failed` stays on its row (unlike `acted`, which carries a failed child's writes). On a run that completed every one of them was contained (caught by a `try_catch`, routed down a `fault` edge, or passed over under `errorHandling.strategy: 'continue_on_error'`) and the run went on. Absent = not tracked (an older run), which is not the same as zero. |
| **nodes** | `{ nodeId: string; nodeType: string; nodeLabel?: string; status: Enum<'success' \| 'failure' \| 'skipped'>; … }[]` | ✅ | Per-node breakdown, in first-execution order |
| **gates** | `{ nodeId: string; targetNodeId: string; edgeId?: string; label?: string; … }[]` | ✅ | Gates that closed during the run, most-skipped first |
| **detailOmitted** | `boolean` | optional | Set when persistence dropped `nodes`/`gates` to keep the stored row bounded — the totals are still exact. Declared so empty arrays are never mistaken for "nothing ran". |

### Nested Shape: `FlowFailureDetails.innerRefusal`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | The inner refusal's code in its WIRE spelling - the ADR-0112 member a record save of the same write answers in `error.code` (e.g. `UNIQUE_VIOLATION`); the closed set `ApiErrorSchema.code` parses against |
| **message** | `string` | ✅ | The inner refusal's own diagnostic text, verbatim, without the node and operation prefixes the run's failure text adds |


---

## FlowInnerRefusal

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| 'INVALID_FORMAT' \| 'VALUE_TOO_LONG' \| 'VALUE_TOO_SHORT' \| 'VALUE_OUT_OF_RANGE' \| … +434 more>` | ✅ | The inner refusal's code in its WIRE spelling - the ADR-0112 member a record save of the same write answers in `error.code` (e.g. `UNIQUE_VIOLATION`); the closed set `ApiErrorSchema.code` parses against |
| **message** | `string` | ✅ | The inner refusal's own diagnostic text, verbatim, without the node and operation prefixes the run's failure text adds |

### Allowed Values: `FlowInnerRefusal.code`

* `VALIDATION_ERROR`
* `INVALID_FIELD`
* `MISSING_REQUIRED_FIELD`
* `INVALID_FORMAT`
* `VALUE_TOO_LONG`
* `VALUE_TOO_SHORT`
* `VALUE_OUT_OF_RANGE`
* `INVALID_REFERENCE`
* `DUPLICATE_VALUE`
* `INVALID_QUERY`
* `INVALID_FILTER`
* `INVALID_SORT`
* `MAX_RECORDS_EXCEEDED`
* `UNAUTHENTICATED`
* `INVALID_CREDENTIALS`
* `EXPIRED_TOKEN`
* `INVALID_TOKEN`
* `SESSION_EXPIRED`
* `MFA_REQUIRED`
* `EMAIL_NOT_VERIFIED`
* `PERMISSION_DENIED`
* `INSUFFICIENT_PRIVILEGES`
* `FIELD_NOT_ACCESSIBLE`
* `RECORD_NOT_ACCESSIBLE`
* `LICENSE_REQUIRED`
* `IP_RESTRICTED`
* `TIME_RESTRICTED`
* `RESOURCE_NOT_FOUND`
* `OBJECT_NOT_FOUND`
* `RECORD_NOT_FOUND`
* `FIELD_NOT_FOUND`
* `ENDPOINT_NOT_FOUND`
* `RESOURCE_CONFLICT`
* `CONCURRENT_MODIFICATION`
* `DELETE_RESTRICTED`
* `DUPLICATE_RECORD`
* `LOCK_CONFLICT`
* `METHOD_NOT_ALLOWED`
* `PRECONDITION_REQUIRED`
* `RATE_LIMIT_EXCEEDED`
* `QUOTA_EXCEEDED`
* `INTERNAL_ERROR`
* `DATABASE_ERROR`
* `TIMEOUT`
* `SERVICE_UNAVAILABLE`
* `NOT_IMPLEMENTED`
* `EXTERNAL_SERVICE_ERROR`
* `INTEGRATION_ERROR`
* `WEBHOOK_DELIVERY_FAILED`
* `ACCESS_UPGRADE_CONFIRMATION_REQUIRED`
* `ACCOUNT_LINK_ID_TOKEN_REFUSED`
* `ACCOUNT_LOCKED`
* `ACTION_CONFIRMATION_REQUIRED`
* `ACTION_DISABLED`
* `ACTION_OUTCOME_UNKNOWN`
* `ACTION_TIMED_OUT`
* `ALREADY_REVERTED`
* `AMBIGUOUS_MATCH`
* `ANALYTICS_DATE_RANGE_UNRECOGNIZED`
* `ANALYTICS_QUERY_FAILED`
* `API_KEY_EXPIRED`
* `API_KEY_EXPIRY_TOO_LONG`
* `API_KEY_INACTIVE`
* `API_KEY_REVOKED`
* `APPROVAL_ACTIONS_FAILED`
* `APPROVAL_APPROVE_FAILED`
* `APPROVAL_COMMENT_FAILED`
* `APPROVAL_REASSIGN_FAILED`
* `APPROVAL_RECALL_FAILED`
* `APPROVAL_REJECT_FAILED`
* `APPROVAL_REMIND_FAILED`
* `APPROVAL_REQUEST_GET_FAILED`
* `APPROVAL_REQUEST_INFO_FAILED`
* `APPROVAL_REQUEST_LIST_FAILED`
* `APPROVAL_RESUBMIT_FAILED`
* `APPROVAL_REVISE_FAILED`
* `ASYNC_NOT_SUPPORTED`
* `ATTACHMENT_DELETE_DENIED`
* `ATTACHMENT_DOWNLOAD_DENIED`
* `ATTACHMENT_HAS_VERSIONS`
* `ATTACHMENT_PARENT_ACCESS`
* `ATTACHMENT_VERSION_CHANGED`
* `AUDIENCE_NOT_ALLOWED`
* `AUDIT_TYPE_NOT_CANONICAL`
* `AUTH_CONFIG_ERROR`
* `AUTH_REQUIRED`
* `AUTOMATION_UNSCOPED_RUN_DATA_ACCESS`
* `BANNED_USER`
* `BATCH_ABORTED`
* `BATCH_NOT_ATOMIC`
* `BATCH_TOO_LARGE`
* `BATCH_UNRESOLVED_REF`
* `BLANK_MATCH_KEY`
* `CHANGE_OWNER_DISABLED`
* `CLONE_DISABLED`
* `CLOUD_FETCH_FAILED`
* `CLOUD_UNCONFIGURED`
* `COMMIT_NOT_FOUND`
* `COMMIT_REVERT_CONFIRMATION_REQUIRED`
* `COMPANY_LIMIT_REACHED`
* `CONCURRENT_UPDATE`
* `CONFLICT`
* `CONFLICTING_MAPPING`
* `CONNECTOR_CREDENTIAL_REJECTED`
* `CONNECTOR_UPSTREAM_CHANGED`
* `CONNECTOR_UPSTREAM_UNAVAILABLE`
* `CONTROLLED_BY_PARENT_MASTER_INVALID`
* `CREATE_FAILED`
* `CREDENTIALS_NAME_DIFFERENT_ACCOUNTS`
* `CUBE_NOT_FOUND`
* `CYCLIC_ARTIFACT_PACKAGES`
* `DATASET_INVALID`
* `DATASOURCE_ADMIN_ERROR`
* `DEFAULT_RECORD_PAGE_CONFLICT`
* `DELEGABLE_SCOPE_FAILED`
* `DELEGATION_SCOPE_VIOLATION`
* `DELETE_HOOK_RESULT_NOT_WRITE_SHAPE`
* `DELIVERY_NEVER_SENT`
* `DELIVERY_NOT_ELIGIBLE`
* `DEPENDENCY_MISSING`
* `DESTRUCTIVE_CHANGE`
* `DEVICE_CODE_FAILED`
* `DOCUMENT_REFUSED`
* `DOCUMENT_ROWS_INVALID`
* `DOMAIN_VERIFICATION_DISABLED`
* `DOMAIN_VERIFICATION_FAILED`
* `DRIVER_UNAVAILABLE`
* `DUPLICATE_ARTIFACT_OBJECT_NAME`
* `DUPLICATE_ARTIFACT_PACKAGE`
* `DUPLICATE_MATCH_KEY`
* `DUPLICATE_REQUEST`
* `DUPLICATE_SOURCE_NOT_A_BASE`
* `EGRESS_ALLOWLIST_INVALID`
* `EGRESS_REFUSED`
* `ELIGIBILITY_UNEVALUABLE`
* `EMAIL_DOMAIN_NOT_ALLOWED`
* `EMAIL_SEND_FAILED`
* `EMAIL_SERVICE_REQUIRED`
* `ENQUEUE_FAILED`
* `ENVIRONMENT_BIND_FAILED`
* `ENVIRONMENT_NOT_FOUND`
* `ENV_ACCESS_DENIED`
* `ERR_AUTONUMBER_COLLISION`
* `ERR_BULK_RESULT_MISMATCH`
* `ERR_CROSS_DATASOURCE_TRANSACTION_WRITE`
* `ERR_CURRENCY_CODE_REQUIRED`
* `ERR_DATASOURCE_UNAVAILABLE`
* `ERR_DRIVER_CONNECT`
* `ERR_EXCHANGE_RATE_MISSING`
* `ERR_FILE_CONSTRAINT`
* `ERR_FILE_REFERENCE_COPY`
* `ERR_HOME_CURRENCY_UNSET`
* `ERR_HOOK_CHANGED_RESTORED_ROW`
* `ERR_HOOK_MOVED_INCREMENT`
* `ERR_HOOK_TARGET_REBIND`
* `ERR_IDEMPOTENCY_KEY_REUSED`
* `ERR_READONLY_FIELD_REJECTED`
* `ERR_SUMMARY_RECOMPUTE`
* `ERR_SYNC_PROVENANCE_WRITE_REFUSED`
* `ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED`
* `ERR_TRANSACTION_BUSY`
* `ERR_TRANSACTION_ENDED`
* `ERR_TRANSACTION_OUTCOME_UNKNOWN`
* `ERR_TRANSACTION_TIME_LIMIT`
* `ERR_TRANSACTION_UNSUPPORTED`
* `ERR_UNIT_CODE_REQUIRED`
* `ERR_UNIT_CODE_RETIRED`
* `ERR_UNIT_CODE_UNKNOWN`
* `ERR_UNIT_DELETE_REFUSED`
* `ERR_UNIT_DIMENSION_MISMATCH`
* `ERR_UNIT_FACTOR_MISSING`
* `ERR_WORK_CALENDAR_INVALID`
* `ERR_WORK_CALENDAR_NOT_MAINTAINED`
* `ERR_WORK_CALENDAR_UNRESOLVED`
* `EXECUTION_ERROR`
* `EXPIRED_OR_REVOKED`
* `EXPIRY_IN_PAST`
* `EXPIRY_TOO_LONG`
* `EXPLAIN_FAILED`
* `EXPORT_NOT_PERMITTED`
* `EXTERNAL_DATASOURCE_ERROR`
* `EXTERNAL_IMPORT_ERROR`
* `EXTERNAL_ROW_CAP_EXCEEDED`
* `EXTERNAL_SCHEMA_MISMATCH`
* `EXTERNAL_SCHEMA_MODE_VIOLATION`
* `EXTERNAL_WRITE_FORBIDDEN`
* `EXTERNAL_WRITE_REFUSED`
* `FEEDS_DISABLED`
* `FIELD_VISIBILITY_UNRESOLVED`
* `FILES_DISABLED`
* `FILE_DOWNLOAD_DENIED`
* `FILE_DOWNLOAD_NOT_PERMITTED`
* `FILE_FIELD_BULK_WRITE_REFUSED`
* `FILE_NOT_FOUND`
* `FILTER_TOKEN_UNKNOWN`
* `FILTER_TOKEN_UNRESOLVED`
* `FIND_HOOK_RESULT_NOT_ARRAY`
* `FIND_ONE_HOOK_RESULT_NOT_RECORD`
* `FLOW_DISABLED`
* `FLOW_FAILED`
* `FLOW_INPUT_SCHEMA_INVALID`
* `FLOW_NO_START_NODE`
* `FORBIDDEN`
* `FORM_ADDRESS_TAKEN`
* `FORM_NOT_FOUND`
* `FORM_RESOLVE_FAILED`
* `FORM_TYPE_SWITCH_REQUIRED`
* `HOOK_ABORTED`
* `HOOK_UNSCOPED_DATA_ACCESS`
* `IMPORT_JOB_CREATE_FAILED`
* `IMPORT_JOB_INTERRUPTED`
* `IMPORT_ROW_FAILED`
* `IMPORT_ROW_OUTCOME_UNKNOWN`
* `INCREMENT_OUT_OF_BOUNDS`
* `INEXACT_MATCH_KEY`
* `INSTALL_MODE_NOT_PERMITTED`
* `INTERNAL`
* `INVALID_ARTIFACT_PACKAGES`
* `INVALID_ARTIFACT_PACKAGE_ENTRY`
* `INVALID_EMAIL`
* `INVALID_EXPIRY`
* `INVALID_METADATA`
* `INVALID_OR_EXPIRED`
* `INVALID_PHONE`
* `INVALID_REQUEST`
* `INVALID_RESUME_TOKEN`
* `INVALID_SCREEN_INPUT`
* `INVALID_SIGNAL`
* `INVALID_SIGNATURE`
* `INVALID_STATE`
* `INVITATION_ALREADY_ACCEPTED`
* `INVITE_EMAIL_FAILED`
* `INVITE_ISSUER_MEMBER_ONLY`
* `INVITE_ISSUER_UNVERIFIED`
* `INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE`
* `INVITE_PLACEMENT_UNSUPPORTED`
* `INVITE_REQUIRES_EMAIL`
* `INVITE_ROLE_ABOVE_ISSUER`
* `INVITE_SMS_FAILED`
* `IP_NOT_ALLOWED`
* `ITEM_LOCKED`
* `KNOWLEDGE_REBUILD_REQUIRED`
* `LAST_LOCAL_CREDENTIAL`
* `LEGACY_ORGANIZATION_ROWS_UNREADABLE`
* `MANIFEST_CONFLICT`
* `MAPPING_FORMAT_MISMATCH`
* `MAPPING_FORMAT_UNSUPPORTED`
* `MAPPING_NOT_FOUND`
* `MAPPING_TARGET_MISMATCH`
* `MARKETPLACE_PROXY_FAILED`
* `MARKETPLACE_STORAGE_FAILED`
* `MARKETPLACE_UNAVAILABLE`
* `MEMORY_MULTI_TENANT_UNSUPPORTED`
* `METADATA_BRANCH`
* `METADATA_CONFLICT`
* `METADATA_NOT_FOUND`
* `METADATA_SCHEMA_INVALID`
* `MIXED_ARTIFACT_COLLECTION_SHAPE`
* `MONGODB_MULTI_TENANT_UNSUPPORTED`
* `MOVE_FAILED`
* `MULTI_REPLICA_PACKAGE_CHANGE_REFUSED`
* `MULTI_UPDATE_HOOK_KEY_DIVERGENCE`
* `NAMESPACE_CONFLICT`
* `NAMESPACE_PREFIX`
* `NEEDS_PASSWORD`
* `NODE_FAILURE`
* `NON_SCALAR_MATCH_KEY`
* `NOTHING_TO_PURGE`
* `NOT_ATTEMPTED`
* `NOT_COMPENSABLE`
* `NOT_CREATABLE`
* `NOT_FOUND`
* `NOT_LOOSE`
* `NOT_OVERRIDABLE`
* `NOT_UNDOABLE`
* `NO_ACTIVE_ORGANIZATION`
* `NO_DRAFT`
* `NO_EXECUTOR`
* `NO_IDENTITY`
* `NO_MATCH`
* `NO_PENDING_VERIFICATION`
* `NO_SUCH_RUN`
* `OAUTH_REGISTER_FAILED`
* `OBJECT_API_DISABLED`
* `OBJECT_API_METHOD_NOT_ALLOWED`
* `OBJECT_OVERLAY_PACKAGE_MISMATCH`
* `OBJECT_OWNERSHIP_CONFLICT`
* `OBJECT_PACKAGE_DISABLED`
* `OPENAPI_UNAVAILABLE`
* `ORGANIZATION_CREATION_DISABLED`
* `ORGANIZATION_MISMATCH`
* `ORGANIZATION_OWNERSHIP_MIGRATION_REQUIRED`
* `ORGANIZATION_SLUG_LOCKED_BY_ACTIVE_ENVIRONMENTS`
* `OS_PLATFORM_INCOMPATIBLE`
* `OS_PROTOCOL_INCOMPATIBLE`
* `PACKAGE_DELETE_FAILED`
* `PACKAGE_DELETE_PARTIAL`
* `PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE`
* `PACKAGE_MANIFEST_INVALID`
* `PACKAGE_PUBLISH_FAILED`
* `PASSWORD_ALREADY_SET`
* `PASSWORD_EXPIRED`
* `PASSWORD_POLICY_VIOLATION`
* `PASSWORD_RESET_REQUIRED`
* `PASSWORD_REUSE`
* `PAYLOAD_TOO_LARGE`
* `PERMISSION_NOT_ALLOWED`
* `PHONE_NOT_ENABLED`
* `PLAN_CHANGED`
* `PLATFORM_AGENT_NOT_SWITCHABLE`
* `PLUGIN_CONTRACT_VIOLATION`
* `PLUGIN_INSTALL_FAILED`
* `PLUGIN_MANIFEST_INVALID`
* `PLUGIN_REGISTER_FAILED`
* `PLUGIN_UI_REQUIRED_KEY_MISSING`
* `PREFLIGHT_FAILED`
* `PREVIEW_CONVERSION_FAILED`
* `PREVIEW_CONVERTER_BUSY`
* `PREVIEW_CONVERTER_TIMEOUT`
* `PREVIEW_CONVERTER_UNREACHABLE`
* `PREVIEW_GENERATING`
* `PREVIEW_LIMIT_REACHED`
* `PREVIEW_NOT_CONFIGURED`
* `PREVIEW_PASSWORD_PROTECTED`
* `PREVIEW_SOURCE_TOO_LARGE`
* `PREVIEW_TYPE_UNSUPPORTED`
* `PROJECT_MEMBERSHIP_REQUIRED`
* `PROJECT_NOT_FOUND`
* `PROJECT_PROVISIONING`
* `PROJECT_PROVISIONING_FAILED`
* `QUERY_OBJECT_MISMATCH`
* `QUERY_ROW_BUDGET_EXCEEDED`
* `QUEUE_NOT_FOUND`
* `RAW_SQL_UNSUPPORTED`
* `READ_BACK_FAILED`
* `READ_SCOPE_COMPILE_FAILED`
* `RECORD_GONE`
* `RECORD_LOCKED`
* `RECORD_NOT_ELIGIBLE`
* `REFERENCE_LEFT_BEHIND`
* `REGISTRY_TYPE_NOT_CANONICAL`
* `REQUEST_NOT_FOUND`
* `RESEED_NO_ROWS`
* `RESEED_SKIPPED`
* `RESTORE_APPROVAL_CANCELLED`
* `RESTORE_PACKAGE_UNINSTALLED`
* `RESTORE_PARENT_IN_RECYCLE_BIN`
* `RESTORE_PARENT_PURGED`
* `RESTORE_UNIQUE_VALUE_TAKEN`
* `RESUME_CHILD_PENDING`
* `RESUME_FAILED`
* `RESUME_IN_PROGRESS`
* `RESUME_TARGET_LOST`
* `ROLE_NOT_FOUND`
* `ROLLED_BACK`
* `ROUTE_NOT_FOUND`
* `RULE_DEFINE_FAILED`
* `RULE_DELETE_FAILED`
* `RULE_EVALUATE_FAILED`
* `RULE_GET_FAILED`
* `RULE_LIST_FAILED`
* `RULE_NOT_FOUND`
* `RUN_NOT_FOUND`
* `SAML_REGISTER_FAILED`
* `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`
* `SELF_REGISTRATION_CLOSED`
* `SERVICE_NOT_REGISTERED`
* `SETTINGS_ACTION_FAILED`
* `SETTINGS_CRYPTO_UNAVAILABLE`
* `SETTINGS_ENGINE_NOT_BOUND`
* `SETTINGS_FORBIDDEN`
* `SETTINGS_LOCKED`
* `SETTINGS_UNKNOWN_KEY`
* `SETTINGS_UNKNOWN_NAMESPACE`
* `SETTINGS_VALIDATION`
* `SHARES_LIST_FAILED`
* `SHARE_GRANT_FAILED`
* `SHARE_REVOKE_FAILED`
* `SHARING_NOT_ENABLED`
* `SIGN_IN_METHOD_HELD`
* `SIGN_IN_REQUIRED`
* `SMS_SERVICE_REQUIRED`
* `SQL_DIALECT_EMISSION_UNSUPPORTED`
* `SSO_REGISTER_FAILED`
* `SSO_REGISTER_FORBIDDEN`
* `STACK_CAPABILITY_UNKNOWN`
* `STACK_COMPOSE_ACTION_KEY_COLLISION`
* `STACK_COMPOSE_COLLECTION_CONFLICT`
* `STACK_COMPOSE_FUNCTIONS_SHAPE_CONFLICT`
* `STACK_COMPOSE_FUNCTION_CONFLICT`
* `STACK_COMPOSE_KEY_CONFLICT`
* `STACK_COMPOSE_OBJECT_CONFLICT`
* `STACK_CROSS_REFERENCE_INVALID`
* `STACK_NAMESPACE_PREFIX_INVALID`
* `STACK_PROVENANCE_MISSING`
* `STACK_SCHEMA_INVALID`
* `STACK_SINGLE_APP_VIOLATION`
* `STACK_TRIGGER_CAPABILITY_REQUIRED`
* `STACK_UNMANAGED_INSTALL_UNCOPYABLE`
* `STACK_WEBHOOK_CAPABILITY_REQUIRED`
* `STORED_TYPE_NOT_CANONICAL`
* `STORE_UNAVAILABLE`
* `SUGGESTION_CONFIRM_FAILED`
* `SUGGESTION_DISMISS_FAILED`
* `SUGGESTION_LIST_FAILED`
* `SUGGESTION_NOT_FOUND`
* `SUGGESTION_STATE`
* `SUMMARY_RECOMPUTE_FAILED`
* `THROTTLED`
* `UNAUTHORIZED`
* `UNIQUE_SCOPE_CONFIRMATION_REQUIRED`
* `UNIQUE_VIOLATION`
* `UNKNOWN_KEY`
* `UNKNOWN_NAMESPACE`
* `UNMANAGED_INSTALL_UNCOPYABLE`
* `UNMANAGED_INSTALL_WALLED_POSTURE`
* `UNSUPPORTED`
* `UNSUPPORTED_QUERY_PARAM`
* `UNSUPPORTED_TRANSFORM`
* `UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE`
* `UPDATE_ID_MISMATCH`
* `UPLOAD_SESSION_EXPIRED`
* `UPLOAD_SESSION_NOT_FOUND`
* `USER_ALREADY_EXISTS`
* `USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL`
* `VALIDATION_FAILED`
* `VERIFICATION_CODE_ATTEMPTS_EXHAUSTED`
* `VERIFICATION_CODE_EXPIRED`
* `VERIFICATION_CODE_INVALID`
* `VERSION_NOT_FOUND`
* `VERSION_NOT_RESTORABLE`
* `WALLED_MEMBERSHIP_POLICY_UNDECLARED`
* `WATERMARKED_COPY_BUSY`
* `WATERMARKED_COPY_FAILED`
* `WATERMARKED_COPY_LIMIT_REACHED`
* `WATERMARKED_COPY_NOT_OFFERED`
* `WATERMARKED_COPY_PASSWORD_PROTECTED`
* `WATERMARKED_COPY_TOO_LARGE`
* `WATERMARKED_COPY_TYPE_UNSUPPORTED`
* `WRITABLE_PACKAGE_REQUIRED`
* `WRONG_PASSWORD`


---

## GetFlowRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Flow machine name (snake_case) |


---

## GetFlowResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ name: string; label: string; description?: string; successMessage?: string; … }` | ✅ | Full flow definition |

### Nested Shape: `GetFlowResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `GetFlowResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `GetFlowResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Machine name |
| **label** | `string` | ✅ | Flow label |
| **description** | `string` | optional |  |
| **successMessage** | `string` | optional | Text for a terminal success, carried on AutomationResult for every terminal run (not only screen flows); the screen-flow UI shows it as a toast instead of a generic "Done". A `{{ }}` template over the run's variables (`{{ enrolledCount }} contacts enrolled`), rendered when the run completes. |
| **errorMessage** | `string` | optional | Text for a terminal failure, carried on AutomationResult for every terminal run (not only screen flows); the screen-flow UI shows it as a toast instead of the raw error. A `{{ }}` template over the run's variables, rendered over the variables at the failure point. |
| **version** | `integer` | optional (default: `1`) | Version number |
| **status** | `Enum<'draft' \| 'active' \| 'obsolete' \| 'invalid'>` | optional (default: `"draft"`) | Deployment status |
| **defaultActive** | `boolean` | optional | Packaged flows only: `false` ships the flow switched off, so it is not armed on an installation until an administrator turns it on with the packaged-flow switch (the activation ledger); the administrator's choice, once made, wins over this default across restarts and upgrades. Absent or `true`: switched on. `status` stays the author's switch: `obsolete`/`invalid` disarm the flow everywhere. A flow authored in the environment is switched by `status` and may not declare this key. |
| **type** | `Enum<'autolaunched' \| 'record_change' \| 'schedule' \| 'screen' \| 'api'>` | ✅ | Flow type |
| **variables** | `{ name: string; type: string; isInput?: boolean; isOutput?: boolean; … }[]` | optional | Flow variables |
| **nodes** | `{ id: string; type: string; label: string; config?: Record<string, any>; … }[]` | ✅ | Flow nodes |
| **edges** | `{ id: string; source: string; target: string; condition?: string \| object; … }[]` | ✅ | Flow connections |
| **runAs** | `Enum<'system' \| 'user'>` | optional (default: `"user"`) | Execution identity for the run: system = elevated (bypasses RLS) — system flows keep system privileges; after an approval decision their attribution user is the decider; user = the human whose act is running this segment: the trigger user until a human decision, the decider after it (RLS-respecting; the nodes after an approval decision run with the decider's identity and permissions, so a node the decider may not perform is refused; a decision made through an OAuth-delegated agent runs them on the agent's consented scope intersected with the decider's permissions). Elevation does not reach identity assignment: a system run's governed writes (insert, update, delete, transfer, restore, purge) to sys_user_position, sys_user_permission_set, sys_invitation and sys_member are refused with PERMISSION_DENIED; declare user for position holdings and permission-set grants (the ADR-0090 D12 delegated-administration gate then judges the user the run acts for), and change invitations and memberships through the organization endpoints. Nor does it reach a ledger: a system run's update, transfer, delete, purge or restore of an object declared managedBy: 'append-only' (the audit log, the activity feed and their siblings) is refused with PERMISSION_DENIED, and so is its delete of a record such a ledger row references, because that delete would change the ledger row; its insert into one is refused too, unless the app that owns the flow owns the object. Nor does it lift the organization wall: a system run for a user has its reads and writes judged by that user's organization wall. A write whose own data names an organization outside it, or empties a record's organization, is refused with PERMISSION_DENIED. Where the wall denies the user (no active organization under isolated, no membership under group), its reads of an organization's records return none, its deletes remove none, and its other writes are refused with PERMISSION_DENIED. A run that began for no caller is not judged by it, after an approval decision too. A record-change run fired by a guest's write (a public form submission, a write through an anonymous door) keeps that guest origin and has its reads and writes judged by the guest's organization wall, as an elevated hook under the same write is, after an approval decision too: the decider is its attribution user and never widens that boundary, and a run that a write of its decided segment starts keeps the same boundary. A segment that runs as its decider (user after a decision, or a user sub-flow started after one) writes as the decider, and a run that write starts begins for the decider. A run with no trigger user has no identity to scope to, so under user its data operations are REFUSED — declare system to make the elevation explicit. This covers schedule/time-relative/api triggers AND any record-change flow fired by a write that carried no user. Except behind an anonymous door: publish refuses system on a flow that an authRequired: false endpoint of type flow triggers (ADR-0138 D2b); serve that caller through an authenticated endpoint, the flow's signed inbound hook, or a public form. A sub-flow declared system and started from a parent's subflow or map step is refused with PERMISSION_DENIED for a run that began for a guest, for a run that names no user and carries no system mark (a record-change run never carries it, whatever wrote the record), for a run acting for an AI service account, and for a run whose user's kind cannot be read; a run for a signed-in person or with the system mark starts it. Put the elevated steps in the entry flow itself (a record-change flow declared system runs them), or start them from an entry a signed-in user or a schedule reaches. For a run that began for a guest or names no user, a sub-flow declared user does the work only after a human decision, when it runs as the decider: before one the run still names no user, and its data steps are refused. A run that names a user (an AI service account, a user whose kind cannot be read) can declare the sub-flow user. Under either value, a signed-in person who starts the flow by name is a member of an organization: one who is a member of none is refused with PERMISSION_DENIED until they are given a membership. An endpoint that needs no sign-in (authRequired: false) serves them as a guest, for a flow declared user only: the run names no user, so its data steps are refused before a human decision. |
| **requiredPermissions** | `string[]` | optional | [ADR-0066 D4] Capabilities required to START this flow, the flow-level twin of an action's requiredPermissions. Checked at every door that starts a flow by name (the trigger route, an action of type flow over REST and MCP run_action, a declared endpoint of type flow): a caller that is not the system principal must hold every named capability, or the door answers 403 PERMISSION_DENIED and nothing runs. An action that starts this flow inherits the list even when it declares none; one that declares its own needs both. A child flow started from a parent's subflow step, or from a map step for an item, is held to the same capability check against the user the run acts for, whatever the parent runAs: a user missing a capability fails the step with the same PERMISSION_DENIED refusal and the child never starts; a run that names a user is judged as that user; a run with no user starts it as the system principal only with the system mark (startedBySystem) and only when it did not begin for a guest; only the server sets the mark (a schedule, a time-relative sweep, a door the system principal calls), and a record-change run never carries it, whatever wrote the record; every other run with no user (a signed inbound hook, every record-change run, a public form submission) holds no capability, so a child that names any capability fails the step with the same refusal. Grants that cannot be read admit no capability. Use this, not current_user.positions inside the flow, to say who may start an elevated (runAs: system) screen or api flow. |
| **errorHandling** | `{ strategy?: Enum<'fail' \| 'retry' \| 'continue_on_error'>; maxRetries?: integer; backoffMs?: integer; backoffMultiplier?: number; … }` | optional | Flow-level error handling configuration. A durable pause ends the retry-governed segment: strategy: 'retry' describes one synchronous dispatch, so a run that parks on an approval/screen/wait node and later resumes gets one attempt for anything that fails after the pause. Protect the post-pause half with its own failure handling in the flow — a try_catch node's retry around the post-resume work, or fault edges to a handler node. |
| **protection** | `{ lock: Enum<'none' \| 'no-overlay' \| 'no-delete' \| 'full'>; reason: string; docsUrl?: string }` | optional | Package author protection block — lock policy for this flow. |
| **_lock** | `Enum<'none' \| 'no-overlay' \| 'no-delete' \| 'full'>` | optional | Item-level lock — controls overlay & delete (ADR-0010). |
| **_lockReason** | `string` | optional | Human-readable reason shown when a write is refused by _lock. |
| **_lockSource** | `Enum<'artifact' \| 'package' \| 'env-forced'>` | optional | Layer that set _lock (artifact \| package \| env-forced). |
| **_provenance** | `Enum<'package' \| 'org' \| 'env-forced' \| 'platform'>` | optional | Origin of the item (package \| org \| env-forced \| platform). |
| **_packageId** | `string` | optional | Owning package machine id. |
| **_packageVersion** | `string` | optional | Owning package version. |
| **_lockDocsUrl** | `string` | optional | Optional documentation link surfaced next to _lockReason. |
| **overrides** | `{ package: string; basedOn: string }` | optional | Override declaration (ADR-0146 D2): `{ package, basedOn }` — this item of "`<base>`.custom" replaces the base package's same-named item whole. `basedOn` is recorded and never gates; a base's upgrade plan reads it only as advice. |


---

## GetRunRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Flow machine name (snake_case) |
| **runId** | `string` | ✅ | Execution run ID |


---

## GetRunResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ id: string; flowName: string; flowVersion?: integer; status: Enum<'pending' \| 'running' \| 'paused' \| 'completed' \| 'failed' \| 'cancelled' \| …>; … }` | ✅ | Full execution log with step details |

### Nested Shape: `GetRunResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `GetRunResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `GetRunResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Execution instance ID |
| **flowName** | `string` | ✅ | Machine name of the executed flow |
| **flowVersion** | `integer` | optional | Version of the flow that was executed |
| **status** | `Enum<'pending' \| 'running' \| 'paused' \| 'completed' \| 'failed' \| 'cancelled' \| …>` | ✅ | Current execution status |
| **refusalMessage** | `string` | optional | Rendered `end` node `message` when `status` is `refused` — the per-record text the flow refused with. Absent on every other status. |
| **trigger** | `{ type: string; recordId?: string; object?: string; userId?: string; … }` | ✅ | What triggered this execution |
| **steps** | `{ nodeId: string; nodeType: string; nodeLabel?: string; status: Enum<'success' \| 'failure' \| 'skipped'>; … }[]` | ✅ | Ordered list of executed steps |
| **summary** | `{ selected: integer; acted: integer; skipped: integer; unmeasured?: integer; … }` | optional | Per-run rollup: records selected / acted on, gate skips, per-node status |
| **variables** | `Record<string, any>` | optional | Final state of flow variables |
| **startedAt** | `string` | ✅ | Execution start timestamp |
| **completedAt** | `string` | optional | Execution completion timestamp |
| **durationMs** | `integer` | optional | Total execution duration in milliseconds |
| **waitMs** | `integer` | optional | Total time the run spent suspended (waiting at a `screen`, `approval`, `wait` or other pausing node), summed over all its pauses, in milliseconds. Included in `durationMs`, which stays the total wall time, so the time spent executing is `durationMs - waitMs`. `0` on a run that never paused; on a `paused` entry, the wait up to the moment the entry was written. Absent when not recorded — a `missed` entry, or a run paused before this was tracked — which is not the same as zero. |
| **runAs** | `Enum<'system' \| 'user'>` | optional | Execution context identity |
| **tenantId** | `string` | optional | Tenant ID for multi-tenant isolation |


---

## ListRunsRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Flow machine name (snake_case) |
| **status** | `Enum<'pending' \| 'running' \| 'paused' \| 'completed' \| 'failed' \| 'cancelled' \| 'timed_out' \| 'retrying' \| 'refused' \| 'missed'>` | optional | Filter by execution status |
| **limit** | `integer` | optional (default: `20`) | Maximum number of runs to return |
| **cursor** | `never` | optional | [REMOVED] `cursor` was removed from GET /api/v1/automation/:name/runs in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) — it was VALIDATED at the boundary and then read by nothing: the option reached the service and the engine never looked at it, no emit site has ever written the response half `nextCursor`, and the only ordering this door has is a required but non-unique `startedAt` timestamp that nothing ever minted a resume point from — so a caller looping "until the cursor runs out" re-read the first and only window forever, with no error. Delete the key. `limit` is the real window and STAYS: it is read end to end (boundary to service to store) and bounded to 1..100, so ask for a wider window instead of a next page. Read the response `hasMore` to learn whether the window was short — it is now COMPUTED from the engine rather than the constant `false` it used to be. |


---

## ListRunsResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ runs: object[]; total?: integer; nextCursor?: string; hasMore: boolean }` | ✅ |  |

### Nested Shape: `ListRunsResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `ListRunsResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `ListRunsResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **runs** | `{ id: string; flowName: string; flowVersion?: integer; status: Enum<'pending' \| 'running' \| 'paused' \| 'completed' \| 'failed' \| 'cancelled' \| …>; … }[]` | ✅ | Execution run logs |
| **total** | `integer` | optional | Total matching runs |
| **nextCursor** | `string` | optional | Cursor for the next page |
| **hasMore** | `boolean` | ✅ | Whether more runs matched than this response carries — widen `limit` to see them. Under `status`, `false` means no further match within the scanned window rather than none at all: the window is taken before the filter is applied. |


---

## PurgeSyncedRowsRequest

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Machine name of the `synced` object the rows are in. |
| **mapping** | `string` | ✅ | Name of the mapping whose rows are removed, as the rows' `_sync_source` column holds it. The mapping need not exist any more. |
| **package** | `string` | ✅ | The package that holds the mapping, as the rows' `_sync_source_package` column names it: a package id, or `_env` for a mapping the environment holds. The package need not be installed any more. |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Machine name of the `synced` object the rows are in. |
| **mapping** | `string` | ✅ | Name of the mapping, as the rows' `_sync_source` column holds it. |
| **withoutPackage** | `true` | ✅ | Removes every row of the mapping's name whose `_sync_source_package` is empty, whichever package's mapping wrote it. Only rows last written before that column existed have it empty. |

---

#### Option 3

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Machine name of the `synced` object the rows are in. |
| **withoutSource** | `true` | ✅ | Removes every row whose `_sync_source` is empty, so it belongs to no mapping: a row pulled before the platform stamped rows, or one a script or another system write created. A pull brings back only what its source still sends. |

---


---

## PurgeSyncedRowsResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ runId: string; object: string; mapping: string \| null; package: string \| null; … }` | ✅ |  |

### Nested Shape: `PurgeSyncedRowsResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `PurgeSyncedRowsResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `PurgeSyncedRowsResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **runId** | `string` | ✅ | Id of the `sys_sync_run` record that says how the purge goes: `status`, `purged_count` and, when it stopped, `failure`. |
| **object** | `string` | ✅ | The object the rows are removed from. |
| **mapping** | `string \| null` | ✅ | The mapping whose rows are removed; null when the rows that name no mapping are. |
| **package** | `string \| null` | ✅ | The package that holds it, or `_env` for the environment; null when the rows with no package or no source are removed. |
| **rows** | `integer` | ✅ | Rows found to remove. |
| **left** | `integer` | ✅ | Rows that stay because they name the mapping but no package, and no run record says which one wrote them. |
| **withoutSource** | `integer` | ✅ | Rows of the object that stay because they name no mapping; `withoutSource: true` removes them. 0 when that was asked for. |
| **jobs** | `{ name: string; packageId?: string }[]` | ✅ | Jobs that still pull the mapping, and so write its rows again at their next run. |
| **sharedWith** | `{ name: string; packageId?: string; mapping: string; mappingPackage?: string }[]` | optional | Enabled jobs that write the same records through another mapping. Records of theirs can be among the removed rows. The purge drops their read position too, so their next pull reads from the start and brings back those its source still sends. Absent when there is none, and when no row is removed. |
| **message** | `string` | ✅ | What was started, in words: that it cannot be undone, and, when rows stay, how to remove them. |


---

## RecordUpdateStart

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | The flow's machine name — the key a client translates its label by (`flows.<name>.label`). |
| **label** | `string` | ✅ | The flow's display label as authored (a client translates it by `name`). |
| **startsApproval** | `boolean` | ✅ | Whether the flow contains an approval node, so the update starts an approval. |


---

## RecordUpdateStartsRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Machine name of the record's object. |
| **recordId** | `string` | ✅ | Id of the record the update would write. |
| **changes** | `Record<string, any>` | ✅ | The proposed update: each field it sets and its new value, keyed by the field's machine name. Every key must be a declared field of `object`; the door refuses any other key `400 VALIDATION_FAILED` before the engine is asked. The record's other fields are read as stored. |


---

## RecordUpdateStartsResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ flows: object[] }` | ✅ |  |

### Nested Shape: `RecordUpdateStartsResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `RecordUpdateStartsResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `RecordUpdateStartsResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **flows** | `{ name: string; label: string; startsApproval: boolean }[]` | ✅ | The flows the update would start, in no promised order. |


---

## ResumeFailureDetails

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **runId** | `string` | ✅ | The run the resume was addressed to - the run that failed, and on the `stranded` arm the run an operator verb can re-arm. Named so a caller acts on an identifier instead of parsing one out of the message |
| **status** | `Enum<'failed' \| 'stranded'>` | optional | The engine's own lifecycle verdict for the run, forwarded verbatim when the producer stamped one and never synthesised by the door - absent when the engine reported no status (a subflow child that failed terminally, an engine that predates the discriminator). `stranded` is the terminally-failed-but-repairable run of `AutomationResult.status`; `failed` says the run ran and was rejected. These two terminal-failure members of that union are the only ones that can reach a 400 |
| **repairable** | `boolean` | ✅ | Whether the engine says this run can still be re-armed by an operator verb. Answered from the engine, two ways, and never from the message text: where the engine stamped a `status`, that word decides (`stranded` is the run whose OWN pause a resume consumed before a downstream node threw); where it stamped none, the door asks the engine's read-only inspection (`IAutomationService.inspectConsumedSuspension`) and relays its verdict. The second half is not a fallback but the honest answer for a real exit: a subflow DELEGATION failure carries no status, because nothing re-arms an ancestor by resuming it, and yet the ancestor's consumed pause is journalled and the restore verb re-arms that chain as one unit. Always present on this arm: an absent member would be indistinguishable from a server that predates this field. Every way of not getting an answer is fail-closed - a service that declares no inspection member, and a store the inspection could not read - because promising a repair verb that will refuse is worse than promising nothing |


---

## RunPullJobRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **package** | `string` | ✅ | The package that holds the job: a package id, or `_env` for a job the environment holds. |
| **job** | `string` | ✅ | Machine name of a job that declares a `pull`. |


---

## RunPullJobResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ runId: string; package: string; job: string; mapping: string; … }` | ✅ |  |

### Nested Shape: `RunPullJobResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `RunPullJobResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `RunPullJobResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **runId** | `string` | ✅ | Id of the `sys_sync_run` record that says how the pull goes: `status`, the counts and, when it failed, `failure`. |
| **package** | `string` | ✅ | The package that holds the job, or `_env` for the environment. |
| **job** | `string` | ✅ | The job that was started. |
| **mapping** | `string` | ✅ | The mapping it pulls. |
| **scheduled** | `boolean` | ✅ | Whether this deployment also runs jobs on their schedule. When false, this job runs only when somebody starts it. |
| **message** | `string` | ✅ | What was started, in words, and that nothing runs on a schedule here when that is so. |


---

## ToggleFlowRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Flow machine name (snake_case) |
| **enabled** | `boolean` | ✅ | Whether to enable (true) or disable (false) the flow |


---

## ToggleFlowResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ name: string; enabled: boolean }` | ✅ |  |

### Nested Shape: `ToggleFlowResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `ToggleFlowResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `ToggleFlowResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Flow name |
| **enabled** | `boolean` | ✅ | New enabled state |


---

## TriggerFlowRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Flow machine name (snake_case) |
| **record** | `Record<string, any>` | optional | Record that triggered the automation |
| **object** | `string` | optional | Object name the record belongs to |
| **event** | `string` | optional | Trigger event type |
| **userId** | `string` | optional | User who triggered the automation |
| **params** | `Record<string, any>` | optional | Additional contextual data |


---

## TriggerFlowResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ success: boolean; output?: any; error?: string; durationMs?: number; … }` | ✅ |  |

### Nested Shape: `TriggerFlowResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `TriggerFlowResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `TriggerFlowResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Whether the automation completed successfully |
| **output** | `any` | optional | Output data from the automation |
| **error** | `string` | optional | Error message if execution failed |
| **durationMs** | `number` | optional | Execution duration in milliseconds |
| **code** | `Enum<'PERMISSION_DENIED' \| 'INVALID_SIGNAL' \| 'RUN_NOT_FOUND' \| 'STORE_UNAVAILABLE' \| …>` | optional | Machine-readable failure classification, set alongside `error` when the caller must distinguish WHY it failed. A closed union - the members and their transport mappings are documented on the contract (`AutomationResult.code`, contracts/automation-service.ts). |
| **fields** | `{ field: string; code: Enum<'required' \| 'invalid_type' \| 'invalid_shape' \| 'unknown_field' \| …>; message: string; label?: string; … }[]` | optional | The field-addressed findings behind an `INVALID_SCREEN_INPUT` refusal, one entry per finding: the screen field's `name`, the field-level code it broke and the engine's English line. One field can carry more than one entry (for instance, a value above a field's `max` but below its larger `min` breaks both bounds). For `unknown_field`, `field` is the key the caller sent, not a declared screen field name. Set with that code only. A transport serves it as `error.details.fields` |
| **status** | `Enum<'completed' \| 'paused' \| 'failed' \| 'stranded' \| 'refused'>` | optional | Lifecycle status. `paused` means the run suspended at a node and can be continued with the resume route. Absent or `completed`/`failed`/`stranded`/`refused` means the run reached a terminal state. `refused` is a first-class refusal: the flow reached an `end` node declaring `outcome: 'refused'` — a successful evaluation that said no, so `success` is true, `successMessage` is absent and the per-record reason is on `refusalMessage`; a runner shows it with Close only. `stranded` is the terminally-failed-but-repairable run: a resume consumed the suspension and a downstream node threw, so the run is recorded as failed and can be re-armed only by an explicit operator verb - never by the resume route, which answers RUN_NOT_FOUND for it. |
| **runId** | `string` | optional | Run id - set when `status` is `paused`, so callers can resume it |
| **screen** | `{ nodeId: string; visitId?: string; title?: string; description?: string; … }` | optional | The screen to render - set when the run paused at a `screen` node awaiting user input. The client collects values for `screen.fields` and resumes the run with them. |
| **successMessage** | `string` | optional | Friendly terminal message rendered from the flow definition on terminal success (its `{{ }}` holes filled over the run's variables, in the run's locale), so a screen-flow runner can show a meaningful toast |
| **errorMessage** | `string` | optional | Friendly terminal message rendered from the flow definition on failure (its `{{ }}` holes filled over the variables at the failure point, in the run's locale) |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, of the refusal a node met inside the run - present exactly when that refusal's producer opted in at throw time (`ApiErrorSchema.userMessage` semantics). Never replaces `error` |
| **innerRefusal** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; message: string }` | optional | The refusal a node met inside the run (a data node's read or write, a `script` node's function resolution, or a `subflow` or `map` step's child flow start refused against the child's `requiredPermissions`), structured: `{ code, message }`, `code` in its wire spelling. Set on a failed run only when a refusal was met; `code` above and `error` are unchanged by it |
| **flowLabel** | `string` | optional | The flow definition's authored `label`, copied verbatim so a runner can name the flow (header, completion toast) and translate it against `flows.<flow>.label`. Set on every result of an evaluation of a registered flow (paused and terminal alike); absent on a refusal carrying `code`. For a subflow chain it is the addressed (parent) run's flow. Never defaulted to the API name |
| **refusalMessage** | `string` | optional | Rendered refusal, set when `status` is `refused` - the `end` node's `message` template interpolated against the run's variables, so it names the record. Authored per-record text (not a flow-level copy like the two above); absent on every other status. A runner shows it with Close only |
| **summary** | `{ selected: integer; acted: integer; skipped: integer; unmeasured?: integer; … }` | optional | What the run did - records selected / acted on, gate skips, per-node status. Set on a TERMINAL result (a paused run has not finished doing it yet). |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'> }[]` | optional | Caller-supplied field values a write step of the run did not store (e.g. a `readonly` field an `update_record` step wrote): the data engine's own drop events, one per object and reason in first-seen order; a field named means at least one write dropped it, not every write. The steps still succeeded and the run's outcome is unchanged - this tells the caller which values never landed. Set on a terminal success only (a run that ended `refused` included), and only when a field was dropped. Delegated writes roll up here too: a `subflow` child's run and each `map` item's run, whether it completed without pausing or paused and resumed. A child run that failed answers no drops, so where a `try_catch` or `fault` edge contains that failure an absent member is not proof the failed child dropped nothing. A `map` item whose paused run an operator cancelled answers none either (its slot in `results` holds the cancelled marker). |
| **refusedWrites** | `{ object: string; total: integer; written: integer; refused: integer; … }[]` | optional | Records the run's steps were given and the platform refused to store, one entry per object with the counts and the first refusal's reason. A `create_record` step with a list goes on past a refused record, so the run can succeed with none of its records stored: read this beside `success`. Set on a terminal success only (a run that ended `refused` included), and only when such a record was refused; the run's outcome is unchanged. It covers the whole run, the steps before a pause included, so whoever resumes a run can read a refusal met before the pause. A `subflow` child's run and each `map` item's run roll up here as `droppedFields` does. An absent member is not proof that no write was refused: a refusal that failed its step and that the flow handled (a `fault` edge, `try_catch`, `continue_on_error`) is counted in `summary.failed`, and a child run that failed hands none up |
| **unusedAnswer** | `{ variables?: string[]; output?: string[]; branchLabel?: string }` | optional | What a resume sent and the run did not use, by name and never by value. A run that waits for a called flow or a batch item that has ended goes on with the result it holds, or without one, and takes nothing from the resume. Set on a successful resume only, and only when something was sent |


---

## UpdateFlowRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Flow machine name (snake_case) |
| **definition** | `{ name: string; label: string; description?: string; successMessage?: string; … }` | ✅ | Complete flow definition to store — the engine requires a full flow; partial update is not implemented |

### Nested Shape: `UpdateFlowRequest.definition`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Machine name |
| **label** | `string` | ✅ | Flow label |
| **description** | `string` | optional |  |
| **successMessage** | `string` | optional | Text for a terminal success, carried on AutomationResult for every terminal run (not only screen flows); the screen-flow UI shows it as a toast instead of a generic "Done". A `{{ }}` template over the run's variables (`{{ enrolledCount }} contacts enrolled`), rendered when the run completes. |
| **errorMessage** | `string` | optional | Text for a terminal failure, carried on AutomationResult for every terminal run (not only screen flows); the screen-flow UI shows it as a toast instead of the raw error. A `{{ }}` template over the run's variables, rendered over the variables at the failure point. |
| **version** | `integer` | optional (default: `1`) | Version number |
| **status** | `Enum<'draft' \| 'active' \| 'obsolete' \| 'invalid'>` | optional (default: `"draft"`) | Deployment status |
| **defaultActive** | `boolean` | optional | Packaged flows only: `false` ships the flow switched off, so it is not armed on an installation until an administrator turns it on with the packaged-flow switch (the activation ledger); the administrator's choice, once made, wins over this default across restarts and upgrades. Absent or `true`: switched on. `status` stays the author's switch: `obsolete`/`invalid` disarm the flow everywhere. A flow authored in the environment is switched by `status` and may not declare this key. |
| **type** | `Enum<'autolaunched' \| 'record_change' \| 'schedule' \| 'screen' \| 'api'>` | ✅ | Flow type |
| **variables** | `{ name: string; type: string; isInput?: boolean; isOutput?: boolean; … }[]` | optional | Flow variables |
| **nodes** | `{ id: string; type: string; label: string; config?: Record<string, any>; … }[]` | ✅ | Flow nodes |
| **edges** | `{ id: string; source: string; target: string; condition?: string \| object; … }[]` | ✅ | Flow connections |
| **runAs** | `Enum<'system' \| 'user'>` | optional (default: `"user"`) | Execution identity for the run: system = elevated (bypasses RLS) — system flows keep system privileges; after an approval decision their attribution user is the decider; user = the human whose act is running this segment: the trigger user until a human decision, the decider after it (RLS-respecting; the nodes after an approval decision run with the decider's identity and permissions, so a node the decider may not perform is refused; a decision made through an OAuth-delegated agent runs them on the agent's consented scope intersected with the decider's permissions). Elevation does not reach identity assignment: a system run's governed writes (insert, update, delete, transfer, restore, purge) to sys_user_position, sys_user_permission_set, sys_invitation and sys_member are refused with PERMISSION_DENIED; declare user for position holdings and permission-set grants (the ADR-0090 D12 delegated-administration gate then judges the user the run acts for), and change invitations and memberships through the organization endpoints. Nor does it reach a ledger: a system run's update, transfer, delete, purge or restore of an object declared managedBy: 'append-only' (the audit log, the activity feed and their siblings) is refused with PERMISSION_DENIED, and so is its delete of a record such a ledger row references, because that delete would change the ledger row; its insert into one is refused too, unless the app that owns the flow owns the object. Nor does it lift the organization wall: a system run for a user has its reads and writes judged by that user's organization wall. A write whose own data names an organization outside it, or empties a record's organization, is refused with PERMISSION_DENIED. Where the wall denies the user (no active organization under isolated, no membership under group), its reads of an organization's records return none, its deletes remove none, and its other writes are refused with PERMISSION_DENIED. A run that began for no caller is not judged by it, after an approval decision too. A record-change run fired by a guest's write (a public form submission, a write through an anonymous door) keeps that guest origin and has its reads and writes judged by the guest's organization wall, as an elevated hook under the same write is, after an approval decision too: the decider is its attribution user and never widens that boundary, and a run that a write of its decided segment starts keeps the same boundary. A segment that runs as its decider (user after a decision, or a user sub-flow started after one) writes as the decider, and a run that write starts begins for the decider. A run with no trigger user has no identity to scope to, so under user its data operations are REFUSED — declare system to make the elevation explicit. This covers schedule/time-relative/api triggers AND any record-change flow fired by a write that carried no user. Except behind an anonymous door: publish refuses system on a flow that an authRequired: false endpoint of type flow triggers (ADR-0138 D2b); serve that caller through an authenticated endpoint, the flow's signed inbound hook, or a public form. A sub-flow declared system and started from a parent's subflow or map step is refused with PERMISSION_DENIED for a run that began for a guest, for a run that names no user and carries no system mark (a record-change run never carries it, whatever wrote the record), for a run acting for an AI service account, and for a run whose user's kind cannot be read; a run for a signed-in person or with the system mark starts it. Put the elevated steps in the entry flow itself (a record-change flow declared system runs them), or start them from an entry a signed-in user or a schedule reaches. For a run that began for a guest or names no user, a sub-flow declared user does the work only after a human decision, when it runs as the decider: before one the run still names no user, and its data steps are refused. A run that names a user (an AI service account, a user whose kind cannot be read) can declare the sub-flow user. Under either value, a signed-in person who starts the flow by name is a member of an organization: one who is a member of none is refused with PERMISSION_DENIED until they are given a membership. An endpoint that needs no sign-in (authRequired: false) serves them as a guest, for a flow declared user only: the run names no user, so its data steps are refused before a human decision. |
| **requiredPermissions** | `string[]` | optional | [ADR-0066 D4] Capabilities required to START this flow, the flow-level twin of an action's requiredPermissions. Checked at every door that starts a flow by name (the trigger route, an action of type flow over REST and MCP run_action, a declared endpoint of type flow): a caller that is not the system principal must hold every named capability, or the door answers 403 PERMISSION_DENIED and nothing runs. An action that starts this flow inherits the list even when it declares none; one that declares its own needs both. A child flow started from a parent's subflow step, or from a map step for an item, is held to the same capability check against the user the run acts for, whatever the parent runAs: a user missing a capability fails the step with the same PERMISSION_DENIED refusal and the child never starts; a run that names a user is judged as that user; a run with no user starts it as the system principal only with the system mark (startedBySystem) and only when it did not begin for a guest; only the server sets the mark (a schedule, a time-relative sweep, a door the system principal calls), and a record-change run never carries it, whatever wrote the record; every other run with no user (a signed inbound hook, every record-change run, a public form submission) holds no capability, so a child that names any capability fails the step with the same refusal. Grants that cannot be read admit no capability. Use this, not current_user.positions inside the flow, to say who may start an elevated (runAs: system) screen or api flow. |
| **errorHandling** | `{ strategy?: Enum<'fail' \| 'retry' \| 'continue_on_error'>; maxRetries?: integer; backoffMs?: integer; backoffMultiplier?: number; … }` | optional | Flow-level error handling configuration. A durable pause ends the retry-governed segment: strategy: 'retry' describes one synchronous dispatch, so a run that parks on an approval/screen/wait node and later resumes gets one attempt for anything that fails after the pause. Protect the post-pause half with its own failure handling in the flow — a try_catch node's retry around the post-resume work, or fault edges to a handler node. |
| **protection** | `{ lock: Enum<'none' \| 'no-overlay' \| 'no-delete' \| 'full'>; reason: string; docsUrl?: string }` | optional | Package author protection block — lock policy for this flow. |
| **_lock** | `Enum<'none' \| 'no-overlay' \| 'no-delete' \| 'full'>` | optional | Item-level lock — controls overlay & delete (ADR-0010). |
| **_lockReason** | `string` | optional | Human-readable reason shown when a write is refused by _lock. |
| **_lockSource** | `Enum<'artifact' \| 'package' \| 'env-forced'>` | optional | Layer that set _lock (artifact \| package \| env-forced). |
| **_provenance** | `Enum<'package' \| 'org' \| 'env-forced' \| 'platform'>` | optional | Origin of the item (package \| org \| env-forced \| platform). |
| **_packageId** | `string` | optional | Owning package machine id. |
| **_packageVersion** | `string` | optional | Owning package version. |
| **_lockDocsUrl** | `string` | optional | Optional documentation link surfaced next to _lockReason. |
| **overrides** | `{ package: string; basedOn: string }` | optional | Override declaration (ADR-0146 D2): `{ package, basedOn }` — this item of "`<base>`.custom" replaces the base package's same-named item whole. `basedOn` is recorded and never gates; a base's upgrade plan reads it only as advice. |


---

## UpdateFlowResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ name: string; label: string; description?: string; successMessage?: string; … }` | ✅ | The updated flow, canonicalized — the parsed shape the engine stored, identical to what a subsequent GET answers |

### Nested Shape: `UpdateFlowResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `UpdateFlowResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `UpdateFlowResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Machine name |
| **label** | `string` | ✅ | Flow label |
| **description** | `string` | optional |  |
| **successMessage** | `string` | optional | Text for a terminal success, carried on AutomationResult for every terminal run (not only screen flows); the screen-flow UI shows it as a toast instead of a generic "Done". A `{{ }}` template over the run's variables (`{{ enrolledCount }} contacts enrolled`), rendered when the run completes. |
| **errorMessage** | `string` | optional | Text for a terminal failure, carried on AutomationResult for every terminal run (not only screen flows); the screen-flow UI shows it as a toast instead of the raw error. A `{{ }}` template over the run's variables, rendered over the variables at the failure point. |
| **version** | `integer` | optional (default: `1`) | Version number |
| **status** | `Enum<'draft' \| 'active' \| 'obsolete' \| 'invalid'>` | optional (default: `"draft"`) | Deployment status |
| **defaultActive** | `boolean` | optional | Packaged flows only: `false` ships the flow switched off, so it is not armed on an installation until an administrator turns it on with the packaged-flow switch (the activation ledger); the administrator's choice, once made, wins over this default across restarts and upgrades. Absent or `true`: switched on. `status` stays the author's switch: `obsolete`/`invalid` disarm the flow everywhere. A flow authored in the environment is switched by `status` and may not declare this key. |
| **type** | `Enum<'autolaunched' \| 'record_change' \| 'schedule' \| 'screen' \| 'api'>` | ✅ | Flow type |
| **variables** | `{ name: string; type: string; isInput?: boolean; isOutput?: boolean; … }[]` | optional | Flow variables |
| **nodes** | `{ id: string; type: string; label: string; config?: Record<string, any>; … }[]` | ✅ | Flow nodes |
| **edges** | `{ id: string; source: string; target: string; condition?: string \| object; … }[]` | ✅ | Flow connections |
| **runAs** | `Enum<'system' \| 'user'>` | optional (default: `"user"`) | Execution identity for the run: system = elevated (bypasses RLS) — system flows keep system privileges; after an approval decision their attribution user is the decider; user = the human whose act is running this segment: the trigger user until a human decision, the decider after it (RLS-respecting; the nodes after an approval decision run with the decider's identity and permissions, so a node the decider may not perform is refused; a decision made through an OAuth-delegated agent runs them on the agent's consented scope intersected with the decider's permissions). Elevation does not reach identity assignment: a system run's governed writes (insert, update, delete, transfer, restore, purge) to sys_user_position, sys_user_permission_set, sys_invitation and sys_member are refused with PERMISSION_DENIED; declare user for position holdings and permission-set grants (the ADR-0090 D12 delegated-administration gate then judges the user the run acts for), and change invitations and memberships through the organization endpoints. Nor does it reach a ledger: a system run's update, transfer, delete, purge or restore of an object declared managedBy: 'append-only' (the audit log, the activity feed and their siblings) is refused with PERMISSION_DENIED, and so is its delete of a record such a ledger row references, because that delete would change the ledger row; its insert into one is refused too, unless the app that owns the flow owns the object. Nor does it lift the organization wall: a system run for a user has its reads and writes judged by that user's organization wall. A write whose own data names an organization outside it, or empties a record's organization, is refused with PERMISSION_DENIED. Where the wall denies the user (no active organization under isolated, no membership under group), its reads of an organization's records return none, its deletes remove none, and its other writes are refused with PERMISSION_DENIED. A run that began for no caller is not judged by it, after an approval decision too. A record-change run fired by a guest's write (a public form submission, a write through an anonymous door) keeps that guest origin and has its reads and writes judged by the guest's organization wall, as an elevated hook under the same write is, after an approval decision too: the decider is its attribution user and never widens that boundary, and a run that a write of its decided segment starts keeps the same boundary. A segment that runs as its decider (user after a decision, or a user sub-flow started after one) writes as the decider, and a run that write starts begins for the decider. A run with no trigger user has no identity to scope to, so under user its data operations are REFUSED — declare system to make the elevation explicit. This covers schedule/time-relative/api triggers AND any record-change flow fired by a write that carried no user. Except behind an anonymous door: publish refuses system on a flow that an authRequired: false endpoint of type flow triggers (ADR-0138 D2b); serve that caller through an authenticated endpoint, the flow's signed inbound hook, or a public form. A sub-flow declared system and started from a parent's subflow or map step is refused with PERMISSION_DENIED for a run that began for a guest, for a run that names no user and carries no system mark (a record-change run never carries it, whatever wrote the record), for a run acting for an AI service account, and for a run whose user's kind cannot be read; a run for a signed-in person or with the system mark starts it. Put the elevated steps in the entry flow itself (a record-change flow declared system runs them), or start them from an entry a signed-in user or a schedule reaches. For a run that began for a guest or names no user, a sub-flow declared user does the work only after a human decision, when it runs as the decider: before one the run still names no user, and its data steps are refused. A run that names a user (an AI service account, a user whose kind cannot be read) can declare the sub-flow user. Under either value, a signed-in person who starts the flow by name is a member of an organization: one who is a member of none is refused with PERMISSION_DENIED until they are given a membership. An endpoint that needs no sign-in (authRequired: false) serves them as a guest, for a flow declared user only: the run names no user, so its data steps are refused before a human decision. |
| **requiredPermissions** | `string[]` | optional | [ADR-0066 D4] Capabilities required to START this flow, the flow-level twin of an action's requiredPermissions. Checked at every door that starts a flow by name (the trigger route, an action of type flow over REST and MCP run_action, a declared endpoint of type flow): a caller that is not the system principal must hold every named capability, or the door answers 403 PERMISSION_DENIED and nothing runs. An action that starts this flow inherits the list even when it declares none; one that declares its own needs both. A child flow started from a parent's subflow step, or from a map step for an item, is held to the same capability check against the user the run acts for, whatever the parent runAs: a user missing a capability fails the step with the same PERMISSION_DENIED refusal and the child never starts; a run that names a user is judged as that user; a run with no user starts it as the system principal only with the system mark (startedBySystem) and only when it did not begin for a guest; only the server sets the mark (a schedule, a time-relative sweep, a door the system principal calls), and a record-change run never carries it, whatever wrote the record; every other run with no user (a signed inbound hook, every record-change run, a public form submission) holds no capability, so a child that names any capability fails the step with the same refusal. Grants that cannot be read admit no capability. Use this, not current_user.positions inside the flow, to say who may start an elevated (runAs: system) screen or api flow. |
| **errorHandling** | `{ strategy?: Enum<'fail' \| 'retry' \| 'continue_on_error'>; maxRetries?: integer; backoffMs?: integer; backoffMultiplier?: number; … }` | optional | Flow-level error handling configuration. A durable pause ends the retry-governed segment: strategy: 'retry' describes one synchronous dispatch, so a run that parks on an approval/screen/wait node and later resumes gets one attempt for anything that fails after the pause. Protect the post-pause half with its own failure handling in the flow — a try_catch node's retry around the post-resume work, or fault edges to a handler node. |
| **protection** | `{ lock: Enum<'none' \| 'no-overlay' \| 'no-delete' \| 'full'>; reason: string; docsUrl?: string }` | optional | Package author protection block — lock policy for this flow. |
| **_lock** | `Enum<'none' \| 'no-overlay' \| 'no-delete' \| 'full'>` | optional | Item-level lock — controls overlay & delete (ADR-0010). |
| **_lockReason** | `string` | optional | Human-readable reason shown when a write is refused by _lock. |
| **_lockSource** | `Enum<'artifact' \| 'package' \| 'env-forced'>` | optional | Layer that set _lock (artifact \| package \| env-forced). |
| **_provenance** | `Enum<'package' \| 'org' \| 'env-forced' \| 'platform'>` | optional | Origin of the item (package \| org \| env-forced \| platform). |
| **_packageId** | `string` | optional | Owning package machine id. |
| **_packageVersion** | `string` | optional | Owning package version. |
| **_lockDocsUrl** | `string` | optional | Optional documentation link surfaced next to _lockReason. |
| **overrides** | `{ package: string; basedOn: string }` | optional | Override declaration (ADR-0146 D2): `{ package, basedOn }` — this item of "`<base>`.custom" replaces the base package's same-named item whole. `basedOn` is recorded and never gates; a base's upgrade plan reads it only as advice. |


---

