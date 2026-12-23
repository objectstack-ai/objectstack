---
'@objectstack/service-automation': minor
'@objectstack/core': minor
'@objectstack/spec': patch
---

feat(service-automation)!: a pull refuses when a source field its mapping reads is gone

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no published skill teaches a mapping's sources; `content/docs/automation/jobs.mdx` and `packages/spec/docs/SYNC_ARCHITECTURE.md` carry the rule and are updated here

**BREAKING** A job's `pull` checks every source field `fieldMapping` reads before it writes. One the source no longer has fails the whole pull with `source_column_missing` (502 `INTEGRATION_ERROR`), naming the field. No row is written or marked deleted, and the read position does not move. Before, the pull succeeded and every copied row kept its old value. ADR-0153 D6.

- **`datasourceSource`**: checked against the remote table on every pull that reads a row, views included. A column that is empty on every row of the first batch costs one more one-row read. A plugin driver is asked for its table list instead, once per pull.
- **`openapi` connector**: checked against the response the document declares, before the call. A document that leaves the record's shape open (a `$ref`, `allOf`, `anyOf`, `oneOf` or `additionalProperties`) is checked by its records.
- **`rest` connector**: checked by the records of a full pull, where a field no record carries is gone. Pages are held in memory until every mapped field has been seen. An incremental pull is not checked.

Fix: restore the field at the source, name the field that replaced it, or remove the `fieldMapping` entry. A dotted source name such as `owner.name` never read into the record, and now refuses. A `rest` source that leaves an empty field out of every record has to send `null`.

**BREAKING** A pull of a `connectorSource` refuses a `targetObject` that is not declared `managedBy: 'synced'` with `mapping_target_refused` (400 `VALIDATION_ERROR`), before the connector is called. `defineStack` refuses such a mapping, and a pull of a `datasourceSource` already did. Before, a connector pull wrote the rows without their `_sync_` columns. ADR-0153 D4. Fix: declare `managedBy: 'synced'` and a `sharingModel` on the target object, as the migration entry `sourced-mapping-upserts-into-synced-object` describes.

Each pull's `sys_sync_run` row has a new field, `drift`: `judged`, or `unjudged, …` with the reason. `@objectstack/core` exports `importMappingEntrySources`, the source names one `fieldMapping` entry reads.

<!-- adr-0087: registered mapping-source-field-gone-refuses-pull, sourced-mapping-upserts-into-synced-object -->
