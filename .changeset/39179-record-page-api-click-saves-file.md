---
'@object-ui/app-shell': patch
'@objectstack/runtime': patch
---

fix(console): an api click the record page fetches itself saves the file it is answered, instead of toasting success with nothing downloaded

Clause-②: no
Metadata-protocol: none

A `type: 'api'` button on a record page whose target answers a file (a print PDF, an export) now saves that file as a download under the name the answer's `Content-Disposition` gives. This covers the click the page sends to its target itself because no object declares the action, when that target is on the console's own origin. An off-origin target still reads as success with no file unless its server exposes `Content-Disposition` to scripts. Before, the page read the PDF as an empty JSON answer and reported success with no file. A declared same-origin action already went through the action door and saved its file; both roads now agree.

The runtime's hosted `/print` route ledger note now says that the host door `dispatchAction`, like MCP `run_action`, answers such an action `502`, since neither can carry a file. Nothing an author writes changes.
