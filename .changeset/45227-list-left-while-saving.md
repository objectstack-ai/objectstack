---
'@object-ui/components': patch
---

fix(ui): a value typed again in a list while its first save is running is saved when the reader leaves the list

Clause-②: no
Metadata-protocol: none

In a list with inline editing, a value committed while the row's earlier save was still running waited for that save. Leaving the list meanwhile lost it, and the first value stayed in the record with nothing said. It is now sent once that save is over, also when the save is refused. Text still being typed when the list goes away is not sent.
