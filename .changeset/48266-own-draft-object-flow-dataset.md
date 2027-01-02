---
'@objectstack/lint': patch
'@objectstack/metadata-protocol': patch
---

fix(lint): publishing only a flow, a dataset or an action on a draft object of its own package says to publish the object

Clause-②: no
Metadata-protocol: none

When a flow, a dataset or an action was published alone and its object was still a draft of the same package, the refusal said to declare a dependency on the package that defines the object, which is the package being written. For a dataset it also called the reference inert at run time. The refusal now says that the object "is not published yet: it is a draft of package …, and a draft does not count", and the fix line says to publish the object first or together with it. It covers a flow's trigger object, its time-relative sweep, its record inputs and the steps that read or write records. An object of another package keeps the old message. The `os explain` texts of `flow-trigger-unknown-object`, `flow-input-unknown-object` and `object-reference-unknown` name the case. What is refused does not change.
