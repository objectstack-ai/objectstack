---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a package copied under a new namespace opens and translates its own dashboards, pages and reports

Clause-②: no
Metadata-protocol: none

When a package is copied under a new namespace (`duplicatePackage`, or an unmanaged install with `targetNamespace`), its dashboards, pages and reports were renamed (`crm_sales` became `crm2_sales`), but the names that open them were not. The copy's app menu (`dashboardName`, `pageName`, `reportName`) still opened the source package's items, and its translation bundle (`dashboards`, `pages`, `reports` keys) still translated the source's items. A dashboard header action that runs a flow (`actionType: 'flow'`) kept the source's flow name in `actionUrl`.

The copy now renames a name at every reference site the derived reference index lists, for every metadata type it lists: dashboards, pages, reports, datasets, actions, apps, views, books, docs, skills, tools and the rest, besides objects and flows. A name is renamed only when it is exactly the name of an item the copy renames. Names of items outside the package stay as written. A report or dashboard widget bound to a dataset of the same package now binds the copy's dataset. Before, that binding kept the source's name, and an unmanaged install with `targetNamespace` of such a package was rolled back whole (`chart-dataset-unknown`). A dashboard header action's `actionUrl` follows the flow rename only beside `actionType: 'flow'`; with any other action type it is a URL or another target and is left as written.

If a renamed name would land on a name the item already holds at the same site (for example a translation keyed by both `crm_sales` and `crm2_sales`), the copy is refused, as it already was for objects and flows: the duplicate lists that item in `failed[]`, and the unmanaged install refuses the whole package. Rename or remove one of the two names on the source, then copy again.

No action needed: nothing changes for a package installed under its own namespace.
