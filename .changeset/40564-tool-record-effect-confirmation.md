---
'@objectstack/spec': minor
'@objectstack/runtime': patch
---

feat(spec,runtime)!: a tool record declares `effect` and its own `requiresConfirmation`, the tool-record door enforces both, and a flow-bound record must declare `effect`

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered tool-record-binding-required) the entry this change extends names effect on a flow binding in its surface, replacement and acceptance text -->

`ToolSchema` gains the two policy keys of ADR-0109's amendment ("Policy fields, and the day each is enforced"), each with the code that enforces it in the tool-record door (`dispatchToolRecord`, `@objectstack/runtime`). Both directions are in this change: the two keys widen what a tool record can say, and `effect` is required on a record whose binding is of type `flow`, which narrows what parses.

- **`effect: 'read' | 'write'`**, required on a record with a `flow` binding: whether a call can change anything. A flow declares no effect of its own, so the record's key decides the confirmation: a `write` call waits for the asking person's confirmation, and a `read` call of a flow in the record's own package runs without asking, an AI service account included. `read` skips that rule only: a customization's record on its base app's flow is still confirmed on every call, and so is a record that declares `requiresConfirmation: true`. The door still reads a stored flow-bound record without `effect` as `write`.
- **`requiresConfirmation: true`**, on either binding: the asking person confirms every call of the tool before it runs, and an AI service account cannot use it. On an action binding it adds to the action's own `ai.requiresConfirmation`, which still applies and cannot be lowered, and to the confirmation a customization-opened tool always needs.

**BREAKING** accept-set narrowing for anyone who authors tool records (`stack.tools`, `*.tool.ts`, a `defineTool` call, a `tool` item saved in an environment). `binding` itself is in no published release yet, so only records written against a prerelease that carries `binding` are affected. No switch restores the old behaviour.

- **FROM:** a tool record with `binding: { type: 'flow', name: 'FLOW' }` and no `effect` parsed, and the door read it as `write`.
- **TO:** that record is refused at parse, at `effect`, with both values in the message (`defineStack`, `os validate`, `os build`, the metadata save door).
- **Fix:** add `effect: 'write'` when the flow can change anything (every call is confirmed), or `effect: 'read'` when it only reads. `{ name: 'lookup_order', …, binding: { type: 'flow', name: 'find_order' } }` → `{ name: 'lookup_order', …, binding: { type: 'flow', name: 'find_order' }, effect: 'read' }`.

Also refused at parse, each at its own key with a reason (all were refused before this change too, as unknown keys):

- `effect` on an `action` binding, where nothing reads it: set `requiresConfirmation: true` on the record (or `ai.requiresConfirmation: true` on the action) to have its calls confirmed;
- `requiresConfirmation: false`: the key only asks for a confirmation and `false` would lower nothing, so omit it;
- either key on a record with no `binding`.

A refused call answers the action door's `428 ACTION_CONFIRMATION_REQUIRED`, so a host asks the person and retries with `confirm: true`, as it does for an action's own flag. No tool record runs yet: no host calls the tool-record door until the cloud registration ships. The upgrade entry `tool-record-binding-required` now names `effect` on a flow binding in its surface, replacement and acceptance text.
