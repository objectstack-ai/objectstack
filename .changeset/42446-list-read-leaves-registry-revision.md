---
'@objectstack/objectql': patch
---

fix(objectql): a metadata list read that registers nothing new leaves the schema registry's revision alone

Clause-②: no
Metadata-protocol: none

On a deployment with stored metadata rows (views, pages and other Studio changes), every list read registered those rows into the schema registry again, and each registration moved `SchemaRegistry#revision` even when the body was the one already there. Every cache keyed on that revision, the bundle door's per-caller validator memo included, therefore missed on every read there. A registration whose body is structurally equal to the one its slot already holds now leaves the revision where it was; any registration that changes a body, a slot or the registry's bookkeeping still moves it, as every other write does. The counted-write wrapper now moves the revision once, after the call, instead of before and after it.
