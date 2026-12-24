---
'@object-ui/app-shell': patch
'@object-ui/core': patch
'@object-ui/i18n': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

fix(ui): a record page's link action opens the right address before the record has loaded

A record page hands its actions the page's own id from the first moment, so a `url` action whose target reads `${ctx.recordId}` opens this record even when it is pressed before the record's read has answered. It used to open an address without the id. After a step to another record, the id is the new record's at once, not the one left behind.

A target that reads a field of the record (`${ctx.record.FIELD}`) needs the loaded record. Until it is there, the click opens nothing and says so: "This record is still loading. Try again in a moment." (`actions.recordStillLoading`, in every language the console ships). A field that is empty on a loaded record is still an empty text in the address, and a related row's action still reads its own row.
