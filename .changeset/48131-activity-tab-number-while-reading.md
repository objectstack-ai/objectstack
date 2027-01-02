---
"@object-ui/app-shell": patch
"@object-ui/plugin-detail": patch
---

Clause-②: no
Metadata-protocol: none

A record page's Activity tab no longer shows one number and then another while the page loads. Where the record's history holds an entry the reader is not shown, the tab named the server's count first and the reader's own count once the history had been read. The tab now shows no number until the history has been read, then the reader's count. A history read that is refused or fails shows the server's count, as before.

`RecordTimelineTotalContext` (`@object-ui/plugin-detail`) also takes `'reading'`, for a host that is still reading the field changes.
