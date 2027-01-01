---
"@objectstack/spec": minor
"@objectstack/lint": minor
"@objectstack/metadata-core": minor
"@object-ui/core": patch
---

feat(spec): an action can record that its handler was checked for a hidden field

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #47662

A handler runs as the system, so `os build` warns where a handler names a field that a permission set hides (`security-action-handler-reads-hidden-field`). An author who had read the handler and found its answer clean had no way to say so, and the warning came back on every build. The action now takes the field and the reason:

```ts
handlerReads: {
  last_stocktake: 'Only checks that a count exists. The answer never carries the date.',
},
```

- An entry settles that warning for this action and this field, whichever permission set hides the field. A blank reason is refused.
- An entry that settles no warning is reported by a new warning, `security-action-handler-reads-unmatched`, so a mark goes when its reason goes.
- It changes nothing at run time: not who is offered the action, not who can read the field. It names a hidden field, so it is served with the handler's source, only to people who may author metadata.
- It is the author's word for the whole handler, shared code included. A later change of the handler is not checked again.
- A server or CLI older than this release does not know the key and refuses an app that carries it.
- `os explain security-action-handler-reads-hidden-field` names it as the third way to settle the warning, after taking the name out of the handler and `requiredPermissions`.
