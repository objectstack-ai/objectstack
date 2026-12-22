---
'@objectstack/service-automation': minor
'@objectstack/spec': patch
---

feat(service-automation)!: a connector pull reads every page and starts from the position it committed

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no published skill teaches a mapping's `connectorSource`; `content/docs/automation/jobs.mdx` and `packages/spec/docs/SYNC_ARCHITECTURE.md` carry the rules and are updated here

A job's `pull` of a mapping with a `connectorSource` now follows the declared `paging` (`page`, `offset`, `cursor`) to the last page, where it read one response before. Each page is written as it is read, and one read position is committed after the last page, on the run's `sys_sync_run` row. The next pull starts there. A pull that is refused or stopped part-way commits nothing, so the next one reads the same records again and the upsert writes them again. A full pull (no `watermark`) that read to its last page also marks the rows the source no longer has, for every paging style.

**The start of an incremental connector pull changed.** It was the highest value stored in the target field; it is now the position the latest committed pull of the mapping stored. No connector pull stored one before this release, so the first pull of each such mapping after the upgrade reads the source from its start, once. The upsert matches the rows it already has. On a `datetime` or `date` target the committed position is never past the moment the read began, so a record changed while the pages are read is read by the next pull.

**Declare `paging` before you upgrade** if the source pages and its mapping does not say so. A mapping with no `paging`, over a source that lists oldest first and caps its response, kept up through the target's highest value. After the upgrade it starts again at the oldest page and advances one response per run, so new changes wait until it has caught up.

**BREAKING** a connector pull now refuses, where it ran before:

- **A record with no value in `watermark.field`** (`source_watermark_missing`, 502 `INTEGRATION_ERROR`): no later pull could be sure to read it. Fix: have the source fill the field on every record, or drop `watermark` and pull the full set.
- **`mode: 'insert'` beside a `watermark`, or beside a `paging` other than `none`** (`upsert_key_empty`, before the source is read). A repeated read would insert the same records twice. This one also meets a mapping already stored. Fix: set `mode: 'upsert'` with an `upsertKey`.
- **A `paging` block that cannot be honoured** (`paging_unhonourable`, 400 `VALIDATION_ERROR`): a stored block the schema would refuse, such as `cursor` with no `nextPath`, or one whose `param` is `watermark.param` too.
- **A source whose pages never end**: a cursor sent before (`paging_cursor_repeated`), a cursor that is neither text nor a number (`paging_cursor_invalid`), or a source that answers an earlier page again (`paging_not_advancing`), all 502 `INTEGRATION_ERROR`. An endpoint that repeats its last page past the end needs `paging.nextPath`, which says where the read stops.

`connectorSource.paging` is `live` in the liveness ledger, so `os validate` and `os lint` no longer warn that nothing reads it.

<!-- adr-0087: not-required (already-registered sourced-mapping-upserts-into-synced-object) the one refusal here that an authored key decides is `mode: 'insert'` on a mapping that pulls, which that entry already carries: `MappingSchema` has refused it at parse since, and the pull now refuses the same mapping when it was stored before and never parsed again. The other refusals answer what the source sent (a record with no watermark value, a page or a cursor sent again) or a `paging` block the schema never accepted, and name no key to rewrite. -->
