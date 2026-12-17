---
'@object-ui/app-shell': patch
---

fix(console): the agent runs list shows every run when one carries a skip word newer than the console

Clause-②: no
Metadata-protocol: none

An agent's runs list now shows the whole page when one skipped run carries a skip reason the console does not know yet, which happens when the host is newer than the console bundle in the browser tab. That run is listed as skipped with no reason line under it; every other run reads as before.

Before, the console checked the page against the skip reasons it was built with, and one unknown reason made it refuse the whole page: an administrator saw the generic "could not load runs" failure instead of the list. The console now drops only a skip reason it does not know, and only on a run whose status is skipped, before it checks the page. Any other answer the run contract does not describe still reads as a failure. No prop, route or metadata changed. Nothing to migrate.
