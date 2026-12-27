---
'@object-ui/app-shell': patch
---

fix(ui): the list of pending changes waits while the system wakes up

Clause-②: no
Metadata-protocol: none

While a system woke up, the list of pending changes failed at the first answer: the changes panel showed an error, and the count of unpublished changes on Home, in Studio and in the preview bar stayed away. They now wait for up to 60 seconds, as the rest of Studio does. Places that show the same list still share one request, and a closed page stops asking.
