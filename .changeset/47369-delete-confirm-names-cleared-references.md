---
"@object-ui/core": minor
"@object-ui/data-objectstack": patch
"@object-ui/app-shell": minor
"@object-ui/plugin-view": patch
"@object-ui/plugin-detail": patch
"@object-ui/i18n": minor
---

feat(console): the delete question says which links the delete clears

Clause-②: yes
Metadata-protocol: none

Deleting a record empties the fields of other records that point at it, and the question said nothing of it. It now names each object and field with the number of records affected: "This also clears the link to it in: Contact (Company): 12. Counts include only the records you can see." The list comes from the server and leaves out what the user may not read. A count that fails or takes over two seconds is left out, and the delete is never held back. Deleting several records names the objects without counts, and past eight references the question says only that links on other records are cleared. All four delete questions say it: the object list, the record page, a list placed on a page, and a related list.

The Recycle bin button of the delete toast, pressed while an edit dialog held typed input, left the page and dropped the input. It now asks first.

`@object-ui/core` gains `attachClearedReferences`, `readClearedReferences`, `describeDeleteClears` and the `clears` option of `recordDelete.confirmCopy`. A server that does not serve `clearedReferences` leaves the question as it was.
