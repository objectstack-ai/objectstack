---
'@objectstack/service-automation': minor
'@objectstack/spec': patch
---

fix(service-automation)!: a pull refuses when the field `deletedField` names is gone, instead of clearing the delete marks

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no published skill teaches a mapping's sources; `content/docs/automation/jobs.mdx` carries the rule and is updated here

A pull reads which rows the source deleted from the field `deletedField` names. When the source no longer had that field, every row read as not deleted: the pull cleared `_sync_deleted_at` on each row it read, so deleted rows showed as live again, and the run ended `completed`. ADR-0153 D3, D6.

**BREAKING** Where the source can tell that the field is gone, the pull now fails with `source_column_missing` (502 `INTEGRATION_ERROR`) before it writes, as it does for a mapped field: a `datasourceSource` whose remote table lacks the column, and an `openapi` connector whose document declares the record without the field. Fix: restore the field or declare it in the document, name another `deletedField`, or declare `deletePolicy: 'ignore'`.

A `rest` connector cannot tell, because many sources send the flag on deleted records only. Its pull still clears the marks of the rows it reads. A run in which no record carried the field now says so on its `sys_sync_run` row: `deletes` reads `unjudged, deletedField not seen`. A new column, `cleared_deleted_count`, holds how many marks the run cleared, on every pull. To make a lost field visible, have the source send the flag on every record, `false` included.

**Were marks cleared before the upgrade?** They were if the source lost the field while a mapping with a `deletedField` was pulled: compare the rows whose flag is set at the source with the copies whose `_sync_deleted_at` is empty. After the field is back, one full pull sets the marks again: `full: true` on a `datasourceSource`, or one run with `watermark` taken out of a `connectorSource`. An incremental pull sets them only on the rows it reads.

<!-- adr-0087: not-required (already-registered mapping-source-field-gone-refuses-pull) that entry registers a sourced mapping naming a source field the source no longer has as refused before the first write; this change puts `deletedField` under that same refusal and edits the entry's surface and replacement to name it -->
