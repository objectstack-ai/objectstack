---
'@object-ui/data-objectstack': patch
---

fix(data-objectstack): `updateDashboard` can name the package it saves into

Clause-②: yes (widening)
Metadata-protocol: none

`ObjectStackAdapter.updateDashboard(name, schema)` could not say which package's dashboard it saves. Where two packages hold a dashboard of the same name, the server refuses a save naming no package with `409 RESOURCE_CONFLICT` and asks for the package, and a caller of this method had no way to give it.

It now takes an optional third argument, `{ packageId }`, sent as `?package=`: `updateDashboard('sales_overview', schema, { packageId: 'com.acme.crm' })`. A call without it sends the same request as before.
