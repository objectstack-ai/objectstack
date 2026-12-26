---
'@object-ui/plugin-grid': patch
'@object-ui/data-objectstack': patch
'@object-ui/types': patch
'@object-ui/i18n': patch
---

feat(plugin-grid): the import wizard offers a saved mapping that brings documents with their lines

Clause-②: yes (widening)
Metadata-protocol: none

One file can bring a document together with its lines through a mapping with `children`. The import wizard now lists such a mapping under Saved mapping and offers its template by the mapping's name. The preview shows the columns of both objects and says that the lines of the file replace the stored lines of a document that is stored already. After Validate data, and in the result, the wizard counts documents and lines, and names each refused document with its rows and the reason of the row at fault. Download failed rows holds every row of a refused document, so that the corrected file brings it whole.

The import of a related list does not offer such a mapping, because it writes the parent record in every row.

`DataSource.downloadImportTemplate` takes an optional `mappingName`. `ImportRecordsResult` and `ImportJobProgressInfo` name the optional `documents` and `lines` counts the server answers. Nothing to migrate.
