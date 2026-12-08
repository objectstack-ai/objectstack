---
'@objectstack/service-automation': patch
---

fix(automation): a connector pull warns on its first run when the action does not declare the watermark parameter

Clause-②: no
Metadata-protocol: none

Who sees it: an author of a connector-backed `mapping` with a `watermark`, reading the server log of the first pull.

- A first incremental pull sends no starting point, so it passed even when the read action does not declare `watermark.param`, and every later pull was refused. The first pull now logs one warning that names the parameter and says to declare it as an `in: query` parameter of the operation. Nothing new is refused.
- The connector input check refuses a key the action does not declare at every door that dispatches a connector action; its internal opt-in switch is gone, so a new door cannot leave it off. Both doors already turned it on, so no answer changes.
