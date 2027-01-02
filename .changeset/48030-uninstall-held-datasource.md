---
'@objectstack/service-datasource': patch
'@objectstack/metadata-protocol': patch
'@objectstack/cloud-connection': patch
---

Uninstalling a package no longer takes away a datasource that objects of other packages are on.

Clause-②: yes (narrowing)
Metadata-protocol: none

BREAKING for what used to be accepted: uninstalling a package that brought a datasource, stored with it or declared by an installed marketplace package, is refused, before anything is removed, while objects of another package, or objects of no package, are on that datasource. The answer is `400 DATASOURCE_ADMIN_ERROR`, as when the datasource itself is deleted, and names the datasource, the first ten objects and their packages. Before, the uninstall succeeded: the next records of a package that names the datasource as its `defaultDatasource` went into the main database, and the records of an object that names the datasource itself could no longer be reached. When it cannot be read which datasources go with the package, or which objects are on them, the answer is `503 SERVICE_UNAVAILABLE` and nothing is removed. To uninstall the package, first uninstall the packages named, or change the rule or the objects that name the datasource.

- The objects of the package being uninstalled do not count, nor those of the other packages that the same uninstall removes. A package whose datasources hold only its own objects is uninstalled as before, and so is one whose datasource another package stores under the same name.
- A pre-uninstall guard (`registerUninstallGuard`) now gets `leaving`, the packages that one uninstall removes together, when the door knows them.

<!-- adr-0087: not-required (no-migration-prescription) No metadata an author writes changes: what narrows is an uninstall that would leave stored objects without their database, which depends on the deployment and no rewrite of the source can settle. -->
