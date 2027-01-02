---
'@object-ui/app-shell': patch
---

fix(console): a link or the browser's Back pressed while a record is saving no longer loses a value the server refuses

Clause-②: no
Metadata-protocol: none

- Pressing a link to another page, or the browser's Back or Forward, while a record is saving now waits for the save, as the record's own buttons do. When the save lands, the page is left without a question. When the server refuses the value, the record stays on the screen with the message, and the console asks before the value is dropped. A save that does not answer within ten seconds is asked about too.
