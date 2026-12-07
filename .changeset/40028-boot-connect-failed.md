---
'@object-ui/app-shell': patch
---

fix(app-shell): the console's boot frame says when the first connection to the server fails, and Retry connects again

Clause-②: no
Metadata-protocol: none

When the console's first connection to the server failed, the boot frame stayed on its grey skeleton for good: the adapter retried discovery for about 31 seconds, then gave up, and nothing on screen changed. The boot frame now reads the connection that is still being made: past about ten seconds it says 「Loading slowly, retrying…」 while those retries run, and once they are spent the skeleton gives way to the same error state the route skeletons already show (「The server did not answer, so this page could not be loaded.」 with Retry). Retry there starts the connection again in place, without reloading the page; the console comes up as soon as the server answers. A console that had already connected keeps its Retry as a page reload.
