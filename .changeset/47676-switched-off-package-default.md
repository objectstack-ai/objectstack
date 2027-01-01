---
'@objectstack/objectql': patch
'@objectstack/service-datasource': patch
---

An app whose own default datasource is switched off or deleted in Setup no longer writes its records into the main database.

Clause-②: yes (narrowing)
Metadata-protocol: none

BREAKING for what used to be accepted, for a datasource made in Setup:

- **Switched off.** Every read and write of what is placed on it now answers `503 ERR_DATASOURCE_UNAVAILABLE`, and the sentence says that the datasource is switched off. This covers the objects of a package that names it as its `defaultDatasource`, which the main database took before without a word, and objects bound by name or by a `datasourceMapping` rule, which got a plain error. It holds after a restart, on every server of a cluster, and for a package installed later. Switch the datasource on again to bring the objects back. A datasource created switched off behaves the same.
- **Deleted.** `DELETE /api/v1/datasources/:name` is now refused (`400`, `details.reason: 'objects_bound'`, with the objects in `details.objects`) also when the objects are there because their package names the datasource as its `defaultDatasource`, or because a mapping rule places them. Before, only objects that name the datasource themselves were counted, and one saved since the last start was missed. The sentence names the package. To delete the datasource, uninstall the package, or change the rule or the objects that name it. When only the platform's own packages hold it, switch it off first.
- The platform's own packages keep answering from the main database while the datasource they name is switched off. A datasource declared in code with `active: false`, and a `defaultDatasource` that no datasource has, keep the package in the main database as before.

**If the default datasource of one of your apps was ever switched off or deleted while the server ran**, look for records left behind in the main database, in the tables that carry the names of the objects of that package. Nothing moves them.

<!-- adr-0087: not-required (no-migration-prescription) No metadata an author writes changes: the same defaultDatasource stays valid, and what narrows is the answer while an administrator has that datasource switched off, and a delete that would leave its objects without their database. -->
