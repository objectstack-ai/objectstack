---
"@object-ui/types": patch
"@object-ui/data-objectstack": patch
"@object-ui/plugin-grid": patch
---

fix(plugin-grid): Undo after a bulk update keeps what someone else changed since

Clause-②: yes (widening)
Metadata-protocol: none

Undo after a list's bulk update wrote the old value back over any change made after the run, and counted that record as undone. It now leaves such a record as it is and lists it as not undone: "This record was changed after that action, so its latest values were kept." A later change to any field of the record counts, by a person or an automation, as it does for the Undo of a single-record action. The other records are restored as before.

`BulkWriteResult` has a new optional member, `versions`: the version each updated record ended at, by record id. The ObjectStack adapter fills it from the server's `updateMany` answer. An adapter that leaves it out keeps working, and Undo then writes without a version, as before. Nothing to migrate.
