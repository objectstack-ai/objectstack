---
'@object-ui/app-shell': patch
---

fix(app-shell): the Packages page's loose-items banner counts only items its links can move into a package

Clause-②: no
Metadata-protocol: none

The banner "N items belong to no package" on Setup → Packages counted every row with no package of every type that takes a runtime write. It counted the platform's `default` datasource, and its "Datasources (1)" link opened Setup's Datasources page, which has no "Loose" list and no way to move a datasource into a package.

- The banner reads only a type whose Studio list offers the "Loose" value. The datasource is not one: every Studio address of a datasource opens Setup's Datasources page, where connections are managed as environment configuration (ADR-0084, amended 2026-11-26, decision 12). Nor is a type that registers its own list page in place of the default list.
- A record the platform registered (served with `_provenance: 'platform'` and no package) is no longer read as loose, by the banner or by the "Loose" list: the move door leaves it out of what it moves and answers `NOT_LOOSE`. Every other package-less item still counts, and still offers the move.
