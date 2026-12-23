# Ai Agent Save Refusal — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

A host's refusal to save or publish a customer-built agent for its plan.

The metadata doors that write an agent (`saveMetaItem`, `publishMetaItem`,
`publishPackageDrafts`) take no locale, so a host that refuses an agent
write for its plan cannot word the refusal in the caller's language. It
names the reason instead, and the client words it, as a client words the
background switch's refusal (`AiAgentBackgroundRefusalReasonSchema`, whose
`free_plan` this spells the same way).

**On the wire.** 403 PERMISSION_DENIED with `error.details.reason` one of
`AiAgentSaveRefusalReasonSchema`; `message` stays the host's own
sentence, which a client shows for a reason it does not know. Nothing is
written when the write is refused.

**Producing it.** The host throws an error that declares `status: 403`,
`code: 'PERMISSION_DENIED'` and `reason`, a member of the list; every
metadata door answers that reason as `details.reason`
(`agentSaveRefusalReason` in `@objectstack/types`). A throw that declares
a reason outside the list keeps it off the wire.

The open edition has no plan and never refuses an agent write for one.

> **Source:** `packages/spec/src/api/ai-agent-save-refusal.zod.ts`

## TypeScript Usage

```typescript
import { AiAgentSaveRefusalErrorSchema, AiAgentSaveRefusalReasonSchema } from '@objectstack/spec/api';
import type { AiAgentSaveRefusalError, AiAgentSaveRefusalReason } from '@objectstack/spec/api';

// Validate data
const result = AiAgentSaveRefusalErrorSchema.parse(data);
```

---

## AiAgentSaveRefusalError

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'PERMISSION_DENIED'>` | ✅ | Error code |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `403` | optional | HTTP status of the response carrying this error |
| **details** | `{ reason: Enum<'free_plan'> }` | ✅ | The reason the host refused the write |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `AiAgentSaveRefusalError.details`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **reason** | `Enum<'free_plan'>` | ✅ | The named refusal |


---

## AiAgentSaveRefusalReason

### Allowed Values

* `free_plan`


---

