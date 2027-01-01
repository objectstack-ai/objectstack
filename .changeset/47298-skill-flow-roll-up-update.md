---
'@objectstack/skills': patch
---

docs(skills): `objectstack-automation` says that no flow stores a roll-up on an update

Clause-②: no
Metadata-protocol: none

Text only. Nothing an author can write changes, and no check is added.

- `references/examples-flows.md` § Failure routing & `runAs` no longer lists roll-ups among the `readonly` fields that a flow with `runAs: 'system'` writes. It says that no update stores a roll-up, whatever the flow runs as, and what to write for another number: a field of its own whose `expression` reads the roll-up.
- A create by a flow with `runAs: 'system'` still stores the value it sends; the text says nothing new about it.
