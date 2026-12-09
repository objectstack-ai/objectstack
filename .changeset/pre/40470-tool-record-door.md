---
'@objectstack/runtime': patch
'@objectstack/metadata-protocol': patch
---

feat(runtime): the tool-record door runs a bound tool record through its target's own door (ADR-0109 A10)

Clause-②: yes (widening)
Metadata-protocol: none

`dispatchToolRecord(kernel, request)` is new in `@objectstack/runtime`. It resolves a tool record by the calling package and its name (ADR-0150: a name two packages hold is refused `409` naming both, never guessed), checks that the record's binding is in reach (the record's own package, and for a record in an app's `.custom` package that app too), maps the record's `input` (a constant, a `{ param }` from the call, or the current user; a declared parameter not named in `input` passes through by name, an undeclared argument is refused `400`), and forwards the call to the target's own door: an action through the action door's admission under the `ai` posture, a flow through the flow-start check and its trigger route. Every gate of those doors runs as before except one: the action's own `ai.exposed` is answered by the door, because the record is the exposure (A1).

A record in an app's `.custom` package that binds an action the app does not expose, and every flow-bound record, waits for the asking person's confirmation: the call answers `428 ACTION_CONFIRMATION_REQUIRED` (the same shape the action door uses, so the assistant can turn it into a question) until it is sent again with `confirm: true`, and an AI service account is refused with `reason: 'service_account'`. A record bound to no package, without a binding, under a platform tool's name, of a platform package, or bound to a platform action or flow opens nothing (`403`).

`@objectstack/metadata-protocol`: the refusal of a `.custom` override that turns on `ai.exposed` now names the supported route, a tool record in the `.custom` package; and publishing a tool record of a `.custom` package that binds the app's unexposed action or one of its flows adds a warning to the publish verdict naming what it opens. Neither changes what an author can write.

Nothing calls the door yet in this repository; the in-product assistant's registration of tool records follows in the cloud runtime. MCP `list_actions` and `run_action` still list and run only actions whose own `ai.exposed` is true.
