---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): "Import as Object" and "Import selected" on a datasource's Tables tab save the object

Clause-②: yes (widening)
Metadata-protocol: none

On an external datasource's page, importing a remote table was always refused with `422 WRITABLE_PACKAGE_REQUIRED`, and "Import selected" imported none of the selected tables. The console saved the object itself and named no package.

Both now import through the server's import route, `POST /api/v1/datasources/NAME/external/tables/TABLE/import`, the one "Sync objects" already uses. The server picks the package: the datasource's own, or, when that package is read-only, its customization package. In the second case the object's name starts with the customization package's prefix, so importing `customers` from a datasource of the read-only package `showcase` creates `showcase_custom_customers`. The import dialog says so before the import, and its result shows the name the object was saved under.

"Allow writes to this object" works as before, and "Import selected" still imports the targets of a lookup first.
