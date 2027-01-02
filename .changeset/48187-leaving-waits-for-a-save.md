---
'@object-ui/app-shell': patch
---

fix(console): closing a record over a save that is then refused no longer loses the typed value

Clause-②: no
Metadata-protocol: none

- Closing the record panel, stepping to another record, or leaving the record page from one of its buttons now waits for a save under way. When the server refuses the value, the record stays on the screen with the message, and the console asks before the value is dropped. When the save lands, the way out goes on without a question. A save that does not answer within ten seconds is asked about too.
- With unsaved edits on a record page and in the panel open over it, closing the panel asks about the panel's own value, and never about the page's, which closing the panel does not lose.
