---
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
---

fix(ui): a list page asks once for the records its rows name, also when the reader may not open them

Clause-②: yes (widening)
Metadata-protocol: none

- An object's list page with a lookup column to records the reader may not open sent one request for every different record on its rows. It now sends one for the rows drawn together, and one more for each part of a long list as it is scrolled into view. A page of 55 rows sent 49. The same holds for the cards on a phone, the gallery, the short list a narrow page region draws, and a grid or a gallery that stands on its own.
- Until that request is answered such a cell shows a quiet placeholder, where it showed the record's raw id.
- Where the request fails, is cut short, or is refused for a reason other than the reader's rights on that object, each cell still asks for its own record, as before.
- `@object-ui/fields` exports `ReferenceReads`, which a list puts round its rows, and `readReferencedRecords` with its type `ReferenceBatchAnswer`. `ReferenceReadStateOf` may carry `ask`.
