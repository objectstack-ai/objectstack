---
'@objectstack/service-knowledge': patch
---

fix(service-knowledge): a build's start onto a source's existing sync-state row is recorded without a false error

Clause-②: no
Metadata-protocol: none

Every boot that built a knowledge source logged `[knowledge] the start of the build of source '…' was not recorded` at error, after the engine's `Insert operation failed … UNIQUE constraint failed: sys_knowledge_sync_state.id` warning, although the row was written. An operator rebuild failed the same way. The start was written by the row's id alone, which the engine runs as a by-id update answering the record, not a count; the record read as "no row changed", and the fallback insert hit the primary key.

The start is now written by id and read by the by-id answer: the record means the row was updated, and `RECORD_NOT_FOUND` means there is no row yet, so it is inserted. A build start onto an existing row is one update and logs nothing; onto no row it is one insert. The once-per-process sync-state error report is no longer spent on this, so a real sync-state write failure is reported again.

Nothing to change in an app or its configuration.
