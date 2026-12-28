---
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
---

fix(ui): a lookup field with several records says "Restricted record" for every one the reader may not open

Clause-②: no
Metadata-protocol: none

- In a list or a related list, a cell that holds several records said "Restricted record" for the first one only and kept the raw id of every other one on the screen. Now each entry the reader may not open says so, and each one they may open shows its name. The overflow chip's list of hidden entries reads the same way.
- All entries are part of the one request the list already sends for the names of its cells. The first entry no longer costs a request of its own per row in a related list.
- Outside a list a cell reads its first entry only, as before.
