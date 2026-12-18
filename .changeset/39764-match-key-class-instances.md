---
'@objectstack/core': patch
---

fix(core): a `matchFields` key value that is a `Map`, `Set`, `Buffer` or other class instance is refused like any other object

Clause-②: no
Metadata-protocol: none

A batch upsert or an import matched by `matchFields` refuses a row whose key value is an object or an array (`NON_SCALAR_MATCH_KEY`). That check used to cover only arrays and plain objects. A class instance from an in-process caller, such as a `Map`, `Set`, `Buffer`, `RegExp` or boxed string, was still sent to the lookup as a key value. Any object is now refused except a `Date`, which is still matched as one date or datetime value. HTTP and JSON callers cannot send a class instance, so they see no change.
