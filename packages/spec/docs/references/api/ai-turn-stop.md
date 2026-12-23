# Ai Turn Stop schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

The stop of a chat turn: the explicit request the person's Stop sends, so
the server ends the turn instead of running it on after the stream closed.

| Method | Path | Request | `data` on success |
|:--|:--|:--|:--|
| POST | `/api/v1/ai/conversations/:id/turns/:turnId/stop` | none | `StopAiTurnResponseSchema` |

`:id` is the conversation the chat request named (`AiChatRequestSchema`'s
`conversationId`) and `:turnId` the turn it ran: the request's `turnId`, or
`resume.turnId` on a resume. The route reads no body and no query
parameter.

## What the stop means

Closing the stream alone tells the server nothing: the turn runs its
remaining rounds, stores them and draws on the caller's AI allowance. A stop
makes the server hold the turn as stopped by the person: a running turn ends
before its next model round or tool batch, an answer that arrives after the
stop is not stored, and at most the round already in flight is spent. Writes
the turn already made are not undone.

## Where a stopped turn's end is stored

The server stores the stopped turn's end, a `TurnEndSchema` with
`stopped: true` and `resumable: false`, on the turn's last stored message,
whatever that message's role. Because no answer that arrives after the stop
is stored, that is often not an answer: it is the person's own message of
the turn when the stop came before any round was stored, and a `tool` row
when the last stored round ended in a tool result. The conversation routes
return it there as `AiConversationMessageSchema.turnEnd`, and a reader takes
a turn's end from the turn's last message of any role, so a reloaded
conversation still shows the turn as stopped.

## Idempotent, and safe to race the turn

The console sends the stop the moment Stop is pressed, before it closes the
stream, so the stop can reach the server before the turn's chat request
does. The answer is `200` in every case the caller may stop, with
`AiTurnStopOutcomeSchema` saying which held: a turn the server had not
started yet is held stopped and does not run when its request arrives; a
repeated stop changes nothing; a turn that had ended for good keeps what it
stored. A caller never needs to retry a stop on an outcome.

## A stopped turn stays stopped

The stop holds the turn by its `turnId`, and a turn can be asked to run more
than once under that id: a retry re-sends the request's `turnId` (the
per-turn idempotency key), and a resume names it in `resume.turnId`. So:

- **Retry and resume after the stop.** A stopped turn is never run again. A
  later chat request naming it, by `turnId` or by `resume.turnId`, runs no
  model round, calls no tool and draws nothing on the allowance. That held
  request answers `200` with a stream that carries no model output: the
  `data-turn-end` part (`TURN_END_PART_TYPE`) with the stopped turn's end
  (`stopped: true`, `resumable: false`), then `finish`. A held
  `stream: false` request answers `200` with `AiChatResponseSchema`,
  `content` the empty string and no `toolCalls` or `usage`; that body has no
  turn end, so its caller reads the stopped end from the conversation
  (`AiConversationMessageSchema.turnEnd`). This is the one case where a
  replay by `turnId` sends a turn end and a resume the server did not offer
  is not refused.
- **A turn that ended resumable.** A turn whose end said `resumable: true`
  has not ended for good: a resume may still arrive, or be on its way. A
  stop of such a turn answers `stopped`, never `already_ended`: the server
  rewrites the stored end with `stopped: true` and `resumable: false`, a
  resume already running ends as a running turn does, and one that arrives
  later is held as above. `already_ended` answers only a turn that ended
  and may not be resumed.
- **A turn the server has not seen yet.** A stop that outruns the turn's
  chat request is kept as a hold on that `turnId` for at least 10 minutes.
  While it is kept, the request that arrives is held as above, and the
  person's message it carries is stored with the stopped turn's end, so a
  reload shows the turn stopped. After that a server may drop a hold no
  request consumed, and a request that arrives later runs as if never
  stopped. A hold no request consumed stores nothing in the conversation.

## Producer and reader

Like the other `/api/v1/ai/**` shapes in `protocol.zod.ts`, this describes
the wire, not a route this repo serves: the producer is the cloud AI service
(`service-ai`), which owns the agent loop the stop ends. The reader is the
console's chat (`useObjectChat` in `@object-ui/plugin-chatbot`). The success
body is the platform envelope `{ success: true, data }` and
`StopAiTurnResponseSchema` is its `data`. A failure body is
`{ success: false, error }` with `error` an `AiTurnStopErrorSchema`. The
framework door answers ahead of the handler, with no `details`: 401
UNAUTHENTICATED for a caller with no session (a route mounted on the HTTP
server answers the flat `{ error, code, message }` body instead, ADR-0112),
501 NOT_IMPLEMENTED when the
deployment serves no AI, and 503 SERVICE_UNAVAILABLE before the AI routes are
published.

The stop is the conversation owner's own, as the other turn routes are: a
conversation that is not the caller's answers 403, and one that does not
exist answers 404.

> **Source:** `packages/spec/src/api/ai-turn-stop.zod.ts`

## TypeScript Usage

```typescript
import { AiTurnStopErrorSchema, AiTurnStopErrorCodeSchema, AiTurnStopOutcomeSchema, StopAiTurnResponseSchema } from '@objectstack/spec/api';
import type { AiTurnStopError, AiTurnStopErrorCode, AiTurnStopOutcome, StopAiTurnResponse } from '@objectstack/spec/api';

// Validate data
const result = AiTurnStopErrorSchema.parse(data);
```

---

## AiTurnStopError

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'UNAUTHENTICATED' \| 'PERMISSION_DENIED' \| 'VALIDATION_ERROR' \| 'RESOURCE_NOT_FOUND' \| 'INTERNAL_ERROR' \| 'NOT_IMPLEMENTED' \| 'SERVICE_UNAVAILABLE'>` | ✅ | Error code |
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


---

## AiTurnStopErrorCode

### Allowed Values

* `UNAUTHENTICATED`
* `PERMISSION_DENIED`
* `VALIDATION_ERROR`
* `RESOURCE_NOT_FOUND`
* `INTERNAL_ERROR`
* `NOT_IMPLEMENTED`
* `SERVICE_UNAVAILABLE`


---

## AiTurnStopOutcome

`stopped` — this request stopped the turn: a running turn (a resumed run included) ends before its next round, a turn the server has not started yet does not run when its request arrives, and a turn that ended resumable may no longer be resumed. `already_stopped` — an earlier stop of the same turn did; nothing changed, and the turn is not running. `already_ended` — the turn had ended for good (its end said `resumable: false`) before the stop arrived; what it stored stands

### Allowed Values

* `stopped`
* `already_stopped`
* `already_ended`


---

## StopAiTurnResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **conversationId** | `string` | ✅ | The conversation of the stopped turn |
| **turnId** | `string` | ✅ | The stopped turn |
| **outcome** | `Enum<'stopped' \| 'already_stopped' \| 'already_ended'>` | ✅ | Which case held when the stop arrived |


---

