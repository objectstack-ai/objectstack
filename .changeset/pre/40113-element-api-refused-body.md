---
'@object-ui/react': patch
---

fix(react): a refused element-API read releases its response body, so the page can reach network idle

Clause-②: no
Metadata-protocol: none

Who sees it: any Console page with an element or navigation entry bound to an `api` data source whose URL answers a refusal (401, 403, 404, 503 or any other non-2xx), and anything that waits on that page for network idle: Playwright `waitUntil: 'networkidle'`, smoke runs, Lighthouse.

- **Before:** the reader failed the read without reading or cancelling the refused answer's body. The browser kept that response open, so the page never reached network idle and such waits timed out. The menu and the element themselves behaved correctly.
- **Now:** the reader cancels the refused answer's body before it fails the read. The failure reads exactly as before ("GET URL answered STATUS."). A host fetch that answers a Response-like without a body fails the same way.
