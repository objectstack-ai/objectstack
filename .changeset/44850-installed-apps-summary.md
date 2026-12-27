---
'@objectstack/spec': minor
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
---

perf(packages): Setup → Installed Apps lists from the package summary, not from every full manifest

Clause-②: yes (widening)
Metadata-protocol: added

Opening Installed Apps downloaded `GET /api/v1/packages`, which carries every installed package's manifest whole, only to draw one line per package. The page now lists from `GET /api/v1/packages/summary`, and reads one package's manifest (`GET /api/v1/packages/:id`) when its detail sheet opens. The list, the Source filter, the badges, the module grouping and the update marks read as before.

`GET /api/v1/packages/summary` serves more per row for this: `source`, `status`, `enabled`, `disableable` and `uninstallable`, and on the manifest `type` and `dependencies` (package id to version range). Each is the same value the full list serves, except that `dependencies` is left out for a package whose manifest holds a list there. It still carries no description and no manifest body. The page and `ListPackageSummariesResponseSchema` both require the five row members, so the console needs a runtime of this version, and so does a client that checks answers against the schema.
