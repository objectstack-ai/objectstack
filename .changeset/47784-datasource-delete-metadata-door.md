---
'@objectstack/metadata-protocol': patch
'@objectstack/service-datasource': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

A datasource that holds objects can no longer be deleted through the metadata API.

Clause-②: yes (narrowing)
Metadata-protocol: none

BREAKING for what used to be accepted: `DELETE /api/v1/meta/datasource/:name` on a stored datasource that holds objects now answers `400 DATASOURCE_ADMIN_ERROR` with the sentence of `DELETE /api/v1/datasources/:name`, and changes nothing. The sentence gives the number of objects and the package; this door does not list the objects. The objects are those that name it, those a `datasourceMapping` rule places there, and those of a package that names it as its `defaultDatasource`. Before, the delete succeeded, and the next records of such a package went into the main database. Undoing the publish that created the datasource keeps it while an object that stays is on it: the undo reports it under `failed` with the same code and sentence. When the objects cannot be read, the answer is `503 SERVICE_UNAVAILABLE`. To delete it, first uninstall the package, or change the rule or the objects that name it.

- A datasource that holds nothing is deleted as before. So are an unpublished draft, a stored row beside a datasource of the same name that your code declares, and a stored row when another package stores a datasource of that name too. A package author's own kernel refuses nothing. Uninstalling the package that brought a datasource still removes it, also while objects of other packages are on it.
- Undoing a publish asks again about an item that something else held, once the rest of the publish is taken back. So a permission set or a position that only an item of the same publish held is now removed by the undo too; before, it stayed and was reported under `failed`.
- `GET /api/v1/datasources/:name` lists what holds the datasource in `boundObjects` and `boundPackages`, and the `details` of the refusal of `DELETE /api/v1/datasources/:name` name the packages in `packages`.
- The delete dialog in Setup lists these objects and names the packages whose default datasource it is, with what to do. Before, it listed only the objects that name the datasource themselves.

<!-- adr-0087: not-required (no-migration-prescription) No metadata an author writes changes: what narrows is a delete that would leave stored objects without their database, which depends on the deployment and no rewrite of the source can settle. -->
