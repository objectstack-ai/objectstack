---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the `_env` address refuses a row stamped to a package that is not installed, before a restart as after

Clause-②: no
Metadata-protocol: none

`GET /meta/TYPE/_env/NAME` answers only the environment's own item (ADR-0150 D5). A row stored with the `package_id` of a package that is **not installed** (an uninstall left it behind, or an import brought it from another environment) names that package as its owner, so it is not the environment's item. Before a restart this read answered **200** and served the row at the environment's address; after a restart the same read answered **409 RESOURCE_CONFLICT** (`not-held-by-qualifier`, naming the package).

The read now answers **409** naming the package before a restart too, so it gives the same answer at any process age. This moves the before-restart answer from 200 to 409. The same applies to an admitted draft read (`?state=draft`) of such a stored draft, which answered 200 before and after a restart and now answers 409, and to an import's `mappingName` spelled `_env/NAME`. Re-installing the package puts the row back under that package's address.

Where the row can still be reached, before and after a restart: its own package address, `?package=PACKAGE` (200, the row), and the read naming no package, `GET /meta/TYPE/NAME` (200, the row, its envelope `packageId` naming the package).

Unchanged: a package-less row of the name is still served at `_env`, before and after a restart; a name nothing holds still answers 404; a row stamped to a disabled package is still withheld (404); a row stamped to an installed package was already refused (409) since the previous fix. What an uninstall does with the rows a package leaves behind is not decided here.
