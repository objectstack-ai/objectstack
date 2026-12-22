---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

Four more times in Studio follow the workspace's time zone instead of the browser's (objectstack#42972).

- An entry on a metadata item's Audit log tab, the catalog snapshot of an external datasource, and the time a permission set was last saved now name the moment by the workspace's clock, as the `datetime` columns and Studio's run panels do.
- So does the time an item in a metadata list changed, and with it the time of each publish in a package's History. Both now use the `datetime` column's face, on its 12-hour clock.
- In locales written on a 24-hour clock, the audit and snapshot times use that 12-hour clock too.
