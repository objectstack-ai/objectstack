---
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/plugin-charts': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

A chart on a page loads when two installed packages each have a dataset of the same name.

The server needs to know which package is asking before it can choose between the two datasets. A dashboard said so and a page did not, so a dataset chart on a page, ordinary or `kind: 'react'`, was answered `409` and showed "Couldn't load chart data". The page now names the package it belongs to, and its charts draw that package's dataset. A page made in the environment belongs to no package and asks as before.

For React code: `SchemaRendererProvider` takes an optional `packageId`, and the context carries it. A nested provider that leaves it out inherits it, and `null` says "no package". `ObjectChart` uses it when it is given no `packageId` of its own.
