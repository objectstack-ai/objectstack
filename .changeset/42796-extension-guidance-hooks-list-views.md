---
'@objectstack/spec': patch
---

docs(spec): the refusal of `hooks` and `listViews` on an object extension says when `defineStack()` checks them

Clause-②: no
Metadata-protocol: none

An object extension that carries `hooks` or `listViews` is refused with a message that names the alternative. That message now says that the check on a top-level hook or view covers `sys_` objects too, that a stack which defines no object of its own is not checked, and that a page of type `list` can show an object another package owns. What is accepted and what is refused does not change.
