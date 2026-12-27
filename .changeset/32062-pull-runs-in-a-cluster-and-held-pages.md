---
'@objectstack/service-automation': patch
'@objectstack/plugin-audit': patch
'@objectstack/objectql': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
'@object-ui/i18n': patch
---

feat(service-automation): a starting server leaves the pulls and purges other servers run, and a pull holds at most 10,000 records in memory

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill teaches a pull's run record; `content/docs/automation/jobs.mdx` does and is updated here

- **Several servers on one database.** A server that starts closes the pulls and purges a stopped server left `running` in `sys_sync_run`. It now leaves those another server is still running, so no pull starts beside a purge that still removes rows. It tells them by the cluster lock each run holds, so this needs a cluster driver other than `memory`; with none, every such row is closed at start, as before. A server that restarts closes its own stopped ones within a minute.
- **Memory.** A full pull of a `rest` connector holds its pages until every mapped field has been seen. It now holds at most 10,000 records. Past them it logs one warning and reads on without keeping any, and if a later record carries the field it reads the source a second time from its start. A source that leaves out empty fields should send `null`.
- **Audit.** A `sys_sync_run` row is run telemetry like `sys_job_run`, and is itself the record of the run, so it does not go to `sys_audit_log` or `sys_activity`. Entries already written stay until their retention ends.
- **Refusal reason.** A mapping that writes in a mode its source cannot be pulled in is refused with the reason `write_mode_unhonourable` instead of `upsert_key_empty`, which now only means that the `upsertKey` is missing. The code and status are the same.
- **Plugin-driver conformance kit.** Nine `window` cases check the reads a pull makes from a plugin driver (`lo <= field < hi`, for an instant, a day and an integer). A driver that sends `>` for `>=` fails them. One that applies neither bound passes, with a message that a pull from it is refused past the row cap.
- **A table with no change-time column.** The description of `datasourceSource.watermark.field` and the docs say that with `full: true` an integer or date column that never changes works, the source's own integer key included. This worked already.
- **`setup.write`.** Its description names the purge, which it allows, in the capability list and in the UI language packs.
- **Text.** The reason of a `degraded` run says that a full pull of a `connectorSource` clears earlier refused rows only when the source declares `paging`.
