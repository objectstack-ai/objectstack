---
"@object-ui/console": patch
"@object-ui/plugin-form": patch
---

Clause-②: no
Metadata-protocol: none

A save on a named form page whose answer comes after the reader has left the form no longer lands on another form. A record left and opened again during the save is a new form: it takes no conflict dialog, no refusal and no values from the earlier save. A save refused as stale after the reader has left says in a message, with the record's name, that it was not saved, also when the form page is gone. A save that succeeds late is confirmed and no longer takes the reader away from where they are.

`useOccSave`: a conflict that arrives after the host has left the record or unmounted ends as `cancelled`; after an unmount its promise used to stay open for ever.
