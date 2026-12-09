---
'@objectstack/spec': minor
'@objectstack/runtime': patch
---

feat(spec,runtime): a tool record declares `effect` and its own `requiresConfirmation`, and the tool-record door enforces both

Clause-②: yes (widening)
Metadata-protocol: added

`ToolSchema` gains the two policy keys of ADR-0109's amendment ("Policy fields"), each with the code that enforces it in the tool-record door (`dispatchToolRecord`, `@objectstack/runtime`):

- **`effect: 'read' | 'write'`**, on a record with a `flow` binding: whether a call can change anything. A flow declares no effect of its own, so the record's key decides the confirmation: a `write` call waits for the asking person's confirmation, and a `read` call of a flow in the record's own package runs without asking, an AI service account included. A flow-bound record without `effect` is read as `write`, as before. `read` skips that rule only: a customization's record on its base app's flow is still confirmed on every call, and so is a record that declares `requiresConfirmation: true`.
- **`requiresConfirmation: true`**, on either binding: the asking person confirms every call of the tool before it runs, and an AI service account cannot use it. On an action binding it adds to the action's own `ai.requiresConfirmation`, which still applies and cannot be lowered, and to the confirmation a customization-opened tool always needs.

Refused at parse, each at its own key with a reason (all were refused before this change too, as unknown keys):

- `effect` on an `action` binding, where nothing reads it: set `requiresConfirmation: true` on the record (or `ai.requiresConfirmation: true` on the action) to have its calls confirmed;
- `requiresConfirmation: false`: the key only asks for a confirmation and `false` would lower nothing, so omit it;
- either key on a record with no `binding`.

A refused call answers the action door's `428 ACTION_CONFIRMATION_REQUIRED`, so a host asks the person and retries with `confirm: true`, as it does for an action's own flag. No tool record runs yet: no host calls the tool-record door until the cloud registration ships.
