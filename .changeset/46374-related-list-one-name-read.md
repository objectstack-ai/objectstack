---
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-list': patch
---

fix(ui): a related list asks once for the records its rows name, also when the reader may not open them

Clause-②: yes (widening)
Metadata-protocol: none

- A related list with a lookup column to records the reader may not open sent one request for every different record on its rows, after the one request that had already asked for all of them. It now sends that one request. A tab of 50 rows that name 50 records sent 51.
- Such a cell reads "Restricted record" as soon as that request is answered. Until then it shows a quiet placeholder, where it showed the record's raw id. On a phone's cards the raw id no longer appears for a moment either.
- Where the request fails, is cut short, or is refused for a reason other than the reader's rights on that object, each cell still asks for its own record, as before. A deleted record reads "Restricted record", as before.
- `@object-ui/fields` exports what a list needs to do the same for its cells: `ReferenceReadsContext`, its types `ReferenceReadState` and `ReferenceReadStateOf`, and `rememberReadRecords`.
