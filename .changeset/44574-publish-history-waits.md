---
'@object-ui/app-shell': patch
---

fix(ui): publish history waits while the system wakes up

Clause-②: no
Metadata-protocol: none

While a system woke up, publish history failed at the first answer, on the overview page of a package in Studio and in the build history panel, and the error stayed after the system was up. It now waits for up to 60 seconds, as the rest of Studio does, and if the wait runs out, Retry reads it again. Reverting is still sent once. A history that is closed, or moves to another package, stops asking, and so does the panel of pending changes.
