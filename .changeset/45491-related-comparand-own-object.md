---
'@objectstack/objectql': patch
---

fix(objectql): a compared field of a related object is judged on that object

Clause-②: no
Metadata-protocol: none

A filter may put a condition on a related object and compare two of its fields: `{ person: { team: { $eq: { $field: 'home' } } } }`. The engine reads both on the related object. The check that keeps `internal: true` fields out of a filter also looked the compared name up on the queried object, so the query was refused `400 INVALID_FIELD` when that object had an internal field `home` of its own. The query now runs, and a roll-up with such a filter saves and computes.

Still refused:

- a comparison that names an internal field of the related object, at every depth;
- a comparison that names an internal field of the queried object on one of its own fields;
- a condition that mixes an operator with fields of the related object, judged on both objects as before.

No change is needed in your code.
