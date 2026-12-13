---
'@objectstack/spec': patch
'@objectstack/lint': patch
'@object-ui/types': patch
---

Clause-②: no
Metadata-protocol: none

docs(spec,lint,types): `runAction` wording states the address rule

The words around a nav item's `runAction` now state one rule everywhere: an address opens an action's own dialog (its params or its declared confirmation), never runs it, and an action with no dialog of its own is neither opened nor run. Updated: the `runAction` description and docblock in `@objectstack/spec` and the generated reference, the message refusing `runAction` with `recordId` (it now says the action would never open, not "auto-run"), the `@object-ui/types` mirror, and the lint surface label, now "Navigation deep-link open". What `runAction` does is unchanged: no key, type, accepted value or behaviour moved, and nothing to migrate.
