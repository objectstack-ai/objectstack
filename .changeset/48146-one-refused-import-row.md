---
'@objectstack/objectql': patch
---

One refused row of an import no longer makes every row fail for a person who may not edit the owner

Clause-②: no
Metadata-protocol: none

An import sends its rows together and, when that is refused (a duplicate, a hook that throws), one by one. The platform had written the owner into the caller's own rows the first time, so the second time field security read it as the person's value and answered `PERMISSION_DENIED` for every row. A write now works on its own copy of each row: what the platform or a middleware fills in is stored and never comes back as the caller's value. An `owner_id` that the caller does send is refused as before, for its row alone.

Code that read a value the platform had filled in from the object it passed to `insert` or `update` must read it from the record those calls return.
