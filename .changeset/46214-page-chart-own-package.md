---
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/plugin-charts': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

A chart on a page loads when two installed packages each have a dataset of the same name.

The server needs to know which package is asking before it can choose between the two datasets. A dashboard said so and a page did not, so a dataset chart on a page, ordinary or `kind: 'react'`, was answered `409` and showed "Couldn't load chart data". The page now names the package it belongs to, and its charts draw that package's dataset. A page made in the environment belongs to no package and asks as before.

**Check after the upgrade: a chart that drew before can be refused now.** A page that named no package was served a dataset name with one holder, whoever held it. A page that a package ships now gets what that package may read, as its dashboards already do (ADR-0150 D3). Its chart is answered `409` and shows "Couldn't load chart data" when the dataset is held only:

- by a package that the page's package does not declare in its `dependencies`, directly or through another. A dataset made in Studio is in such a package unless the page's package declares it;
- by the environment itself, bound to no package.

The fix: ship the dataset in the page's package, or add the package that holds it to the `dependencies` of the page's package. When that package already depends on the page's package, the dependency would be a cycle: move the page into that package, or the dataset into the page's. For a dataset bound to no package there is nothing to depend on, so ship it in the page's package.

For React code: `SchemaRendererProvider` takes an optional `packageId`, and the context carries it. A nested provider that leaves it out inherits it, and `null` says "no package". `ObjectChart` uses it when it is given no `packageId` of its own.
