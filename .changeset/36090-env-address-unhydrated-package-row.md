---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the `_env` address no longer serves a package's stored row before a restart

Clause-②: no
Metadata-protocol: none

`GET /meta/TYPE/_env/NAME` answers only the environment's own item (ADR-0150 D5). A row stored with the `package_id` of an installed, enabled package that ships nothing of that name is that package's item, not the environment's. Before a restart, the registry had not read that row, so this read answered **200** and served the package's row at the environment's address; after a restart the same read answered **409 RESOURCE_CONFLICT** (`not-held-by-qualifier`, naming the package).

The read now answers **409** naming the package before a restart too, so it gives the same answer at any process age. This moves the before-restart answer from 200 to 409. The same applies to an admitted draft read (`?state=draft`, `?preview=draft`) of such a package's stored draft, which also answered 200 and now answers 409, and to an import's `mappingName` spelled `_env/NAME`.

The row is still readable at its own address: `?package=PACKAGE` (or the package's namespace path `/meta/TYPE/NAMESPACE/NAME`).

Unchanged: a package-less row of the name is still served at `_env`, before and after a restart; a name nothing holds still answers 404; a row stamped to a disabled package is still withheld (404); a row stamped to a package that is not installed is answered as before.
