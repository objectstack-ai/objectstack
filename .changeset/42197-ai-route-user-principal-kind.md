---
'@objectstack/spec': patch
'@objectstack/runtime': patch
---

feat(spec,runtime): an AI route's `req.user` says what kind of principal is calling and whom an agent acts for

Clause-②: yes (widening)
Metadata-protocol: none

`AIRouteUser` (`@objectstack/spec/contracts`), the user an AI route handler receives, gains two optional members with the same words and meaning as the tool execution context's members of the same name:

- **`principalKind`** — `ExecutionContext.principalKind`, carried as is: `'human'` for a person, `'agent'` for an AI service account acting for itself or an agent acting for a person.
- **`onBehalfOf`** — `ExecutionContext.onBehalfOf`, carried as is: the person an agent acts for. Absent when the caller acts for itself.

The runtime's AI route dispatch now writes both from the request's execution context, beside `impersonatedBy` and `credential`. Each key is absent, never `undefined`, when the context states nothing.

A host whose AI routes build the tool actor from `req.user` can now copy the kind onto the tool execution context, so a tool door whose rule depends on who is acting (a rule that holds for a person and not for an agent acting for itself) reads one value from the identity step instead of re-deriving it from the credential or the user record. Nothing in this repository reads the new members yet, and no existing key changes.
