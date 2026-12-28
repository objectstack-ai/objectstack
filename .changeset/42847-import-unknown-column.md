---
"@objectstack/service-datasource": patch
---

fix(service-datasource)!: refuse to draft or import an external table when `includeColumns` names a column it does not have

Clause-②: yes (narrowing)
Metadata-protocol: none
<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export is removed and no stored row is converted; what narrows is which draft and import requests are accepted; the list of columns is an option of the request and is not stored, so no migration can tell an object that lacks a column by mistake from one that lacks it on purpose -->

An unknown name in `includeColumns` was ignored. The import answered `201` and saved an object without that column, or an object with no fields at all when every name was unknown.

**BREAKING** for a caller of `POST /api/v1/datasources/:name/external/tables/:remote/draft` or `/import` (and `POST /api/v1/datasources/:name/object-draft`, or `generateObjectDraft` and `importObject` in process) that sends such a name. FROM: `2xx`, with the unknown names left out. TO: `400` with the reason `column_not_found` and the unknown names in `details.columns`, and nothing is saved. The code is `EXTERNAL_DATASOURCE_ERROR` for a draft and `EXTERNAL_IMPORT_ERROR` for an import. Fix: send only names the remote table has, in the same upper and lower case. A request without `includeColumns`, or with known names only, is answered as before.
