---
'@objectstack/metadata-protocol': patch
'@objectstack/service-datasource': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

A datasource that holds objects can no longer be deleted through the metadata API.

Clause-②: yes (narrowing)
Metadata-protocol: none

BREAKING for what used to be accepted: `DELETE /api/v1/meta/datasource/:name` on a stored datasource that holds objects now answers what `DELETE /api/v1/datasources/:name` answers, `400 DATASOURCE_ADMIN_ERROR`, and changes nothing. The objects are those that name it, those a `datasourceMapping` rule places there, and those of a package that names it as its `defaultDatasource`. Before, the delete succeeded, and the next records of such a package went into the main database. Undoing the publish that created the datasource is refused the same way, while an object that stays is on it. When the objects cannot be read, the answer is `503 SERVICE_UNAVAILABLE`. To delete it, first uninstall the package, or change the rule or the objects that name it.

- A datasource that holds nothing is deleted as before. So are an unpublished draft, and a stored row beside a datasource of the same name that your code declares. Uninstalling the package that brought a datasource still removes it.
- `GET /api/v1/datasources/:name` lists what holds the datasource in `boundObjects` and `boundPackages`, and the `details` of the refusal name the packages in `packages`.
- The delete dialog in Setup lists these objects and names the package to uninstall first. Before, it listed only the objects that name the datasource themselves.

<!-- adr-0087: not-required (no-migration-prescription) No metadata an author writes changes: what narrows is a delete that would leave stored objects without their database, which depends on the deployment and no rewrite of the source can settle. -->
