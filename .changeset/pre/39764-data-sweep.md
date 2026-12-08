---
'@objectstack/types': patch
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-audit': patch
'@object-ui/plugin-report': patch
---

fix(types): a write refused under `strictReadonlyWrites` is answered `403 FIELD_NOT_ACCESSIBLE`, not `404 OBJECT_NOT_FOUND`; plus record-lock and audit retention texts

Clause-②: no
Metadata-protocol: none

- **@objectstack/types:** the shared data-error classification now reads the engine's `ERR_READONLY_FIELD_REJECTED` refusal by its code and answers `403 FIELD_NOT_ACCESSIBLE`, naming the object and the read-only fields, the same answer the record-file door and the change-owner verb already give it. Before, the engine's sentence quoted the object and said "not", so the unknown-object text heuristic answered `404 OBJECT_NOT_FOUND` ("Object 'X' is not registered"). No public data door passes `strictReadonlyWrites` without translating the refusal itself, so this reaches in-process callers that let the refusal through.
- **@objectstack/plugin-approvals:** the data layer's lock read no longer reads a line object's foreign keys a second time for the approval-passage check when none of its masters declares `closedStates` (no such master can be in a passage). Answers are unchanged.
- **@objectstack/plugin-audit:** the README now says that a permanent delete (the recycle bin's purge) does not erase the copies of a record's field values in the audit log, the activity feed or notifications, and how long each one lasts.
- **@object-ui/plugin-report:** the package README documented `ReportBuilder` as removed in the 9.0 cutover while the package exports it. It now documents the exported builder and its props, including the `emptySource` slot (a host block under the data source picker, handed `pickSource`), and keeps the removal note for the pre-9.0 authoring parts that are really gone (`ScheduleConfig`, `ChartConfig`, the column and grouping editors, the drill-handler helpers).
