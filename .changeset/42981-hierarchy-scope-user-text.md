---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a permission set refused for a record scope this environment does not support says so in the author's language

Clause-②: no
Metadata-protocol: none

The runtime authoring gate's `hierarchy-scope-capability-required` finding now carries a `userMessage` in every platform locale, on a publish's 422 and on a draft save's warning. It names the permission set, the object, the setting and the scope in Setup's words, and says which scopes to choose instead. The rule id, `path`, `message`, `hint` and the verdict are unchanged.
