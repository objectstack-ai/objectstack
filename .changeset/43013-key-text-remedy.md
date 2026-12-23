---
'@objectstack/objectql': patch
---

fix(objectql): the refusal of a text key says how to declare a table keyed by text

Clause-②: no
Metadata-protocol: none

An external object that declares no `id` is judged as keyed by a number, so a text key such as `"12e45678"` is refused, in a filter with `400 INVALID_FILTER` and in a create with `400 VALIDATION_FAILED`. The message only advised to send the key as digits, which does not help where the remote table really is keyed by text. It now also says to declare the object's `id` with `type: 'text'`. With that declaration the key is taken as written.

What is refused, and the error codes, are unchanged.
