---
'@objectstack/spec': minor
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
---

fix(app-shell): Studio's pages read the package summary instead of every installed package's manifest

Clause-②: yes (widening)
Metadata-protocol: added

Opening a page in Studio downloaded `GET /api/v1/packages` whole, every installed package's manifest included (4.2 MB on a hosted environment), to show a package's name or to know whether it can be edited. Those pages, and the in-app Design menus and Setup's Public forms page, now read `GET /api/v1/packages/summary`: a few KB, answered `304` with no body while nothing changed. A few places still read the full list, because they need a manifest whole or a member only that list serves: the object picker, a tool's and an agent's pickers, a package's Overview and its Edit dialog, a translation's page, and the Access pages of a read-only package.

`GET /api/v1/packages/summary` serves two more members, both optional: `manifest.version`, and `admittedTypes` on a package that restricts the metadata types it takes. `PackageSummarySchema` and `PackageSummaryManifestSchema` declare them.
