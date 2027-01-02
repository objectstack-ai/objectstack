---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

The record side panel of an object's data page and of an app's list page no longer closes over a typed value. ✕, Esc and a press outside the panel now wait for a save under way and ask before an unsaved or refused value is dropped, as the object view's panel already does; on the data page so do "Open as full page" and "Ask AI". Closing with ✕ also takes the record out of the address, so a reload no longer opens the panel again and the same record can be reopened from its row.
