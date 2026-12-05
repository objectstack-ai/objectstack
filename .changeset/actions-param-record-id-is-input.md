---
'@objectstack/skills': patch
---

docs(skills): the actions page of objectstack-ui says a record id in an action's own params is input the body checks

Clause-②: no
Metadata-protocol: none

`skills/objectstack-ui/rules/actions.md`, in the section on the body's `ctx`, now says which ids the platform reads as the caller for an action body or a registered handler: the call's `recordId` and its `_selectedIds`, and no other. A record id that arrives in the action's own params (a lookup param, or a custom key a handler action passes through) is the body's input, and the body, which runs trusted, checks it against `ctx.user` before acting on it.

`content/docs/ui/actions.mdx` says the same under "Authorization inside an action", beside the text on the selection read and the param pass-through, and points at the flow start door, which does load an input a flow reads as a record id in the caller's own scope.

Nothing in the platform changes; this is how the action door already behaves.

The text is paid for inside the file, which goes from 16282 to 16281 bytes and stays at 4071 priced tokens. What leaves: the `ctx` sentence's words "server-side", "target" and "scoped"; from the examples, the `errorMessage` line of the reassign example (the `successMessage` / `errorMessage` bullet above it still teaches the key), the `successMessage` line and the second `visible` clause of the convert example, and the `timeoutMs` line and the `status` value of the add-to-campaign example (a body's `timeoutMs` is taught in objectstack-data, `references/data-hooks.md`); and a few connecting words in the new-tab warning and the closing note on lines written past the action.
