---
'@object-ui/app-shell': patch
---

feat(app-shell): the workbench home's own wait draws the home skeleton

Clause-②: no
Metadata-protocol: none

- While the workbench home waits for the apps list, the admin verdict and the first apps read, it draws the same home skeleton the route slot and the page's module loader drew before it (greeting, a row of app tiles, two list cards), no longer a "Loading…" line. The home now lands from one shape.
