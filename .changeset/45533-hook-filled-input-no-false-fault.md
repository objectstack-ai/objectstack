---
"@objectstack/objectql": patch
---

Creating a record no longer logs that a stored field "could not be evaluated" when a `beforeInsert` hook fills its input (#45533).

Clause-②: no
Metadata-protocol: none

A stored field's `expression` is computed before the `beforeInsert` hooks, so a hook is handed its value, and again after them; the second value is the one stored. The first computation's fault was logged as `formula field … could not be evaluated, so it reads null`, although the hook went on to fill the input and the record was stored with the right value. The line also used up the one report a field gets per engine instance.

Now only the computation after the hooks reports, once per field as before. A create that a hook refuses stores no record, so it no longer logs a fault of the expression; the caller gets the hook's refusal. No stored value changes.
