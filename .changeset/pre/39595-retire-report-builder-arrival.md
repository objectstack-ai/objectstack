---
'@object-ui/app-shell': patch
---

refactor(console): retire the report builder's own arrival state, now that Studio reports open in the app's design mode

Clause-②: no
Metadata-protocol: none

Who sees it: nobody; no behavior changes. A report opened from a Studio list already enters the app's design mode with the report selected; the older navigation state that asked the report page to open its builder had no producer left, so its writer, reader and the page's effect that cleared it are removed.
