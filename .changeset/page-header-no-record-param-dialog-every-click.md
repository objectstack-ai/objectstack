---
'@object-ui/components': patch
---

fix(ui): a page header action on a page with no record asks for its params on every click

Clause-②: no
Metadata-protocol: none

On a page with no record behind it, a `page:header` action that collects params (`params` as a list of fields) opened its param dialog on the first click only. The second click opened no dialog and ran again with the first click's values, because the header handed the action runner the same action object each time and the runner stores the collected values on it. The header now hands the runner a fresh copy on every click, as it already did on a record page, so every click asks again. No metadata changed. Nothing to migrate.
