---
'@objectstack/spec': patch
---

fix(spec): the form move reads action targets walking each object once

Clause-②: no
Metadata-protocol: none

`view-forms-to-form-items` keeps a view form that a `type: 'form'` action opens, and it finds those actions by reading the whole stack. That read now walks each object once, from the shallowest depth it is reached at. A stack that refers back to itself, such as a boot definition that carries live plugin instances beside a view form, converts in one pass instead of walking without end. The targets found are the same as before.
