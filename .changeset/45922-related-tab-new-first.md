---
'@object-ui/plugin-detail': patch
'@object-ui/i18n': patch
---

feat(ui): on a related tab linked by a plain lookup, New is the button, and Link existing and Import are in a menu beside it

Clause-②: no
Metadata-protocol: none

On a record page's related tab whose child points at the parent with a `lookup` field, the button is now **New**, which opens the create form with the parent filled in. It used to be **Add**, which opened a picker of existing records and held New as its first row. The picker is still there, renamed **Link existing**, in a **⋮** menu beside New, together with **Import**. A user who may link but not create gets **Link existing** as the button; one who may only create gets **New** alone. No metadata key is needed.

Related lists with an authored `add`, link tables and `master_detail` children keep their buttons as they were, from the width of a tablet up.
