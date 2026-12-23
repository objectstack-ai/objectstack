---
'@objectstack/lint': patch
---

fix(lint): the publish door now refuses an agent write-back to a picklist-backed select, as `os validate` and `os build` already do

Clause-②: no
Metadata-protocol: none

`agent-write-back-select-no-inline-options` refuses a select field that takes its options from a shared `picklist`: the values a run may write must be on the field itself. The runtime publish door judges the agent against the objects as the host serves them, and every served object carries a picklist field with the list's options written beside `picklist`. The rule read those options as the field's own, so a write-back naming such a field, in the one-field or the several-field form, published at the door while `os validate` and `os build` refused it.

A field that names a `picklist` now counts as declaring no options of its own whether or not served options sit beside it, so both doors give the same verdict. A select with inline options and no `picklist` is judged as before, including the `allowedValues` check against its options. Nothing an author can write changes.
